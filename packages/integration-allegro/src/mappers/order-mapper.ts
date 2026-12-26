import type { CreateOrderRequest, Address } from "@openbase/contracts";
import type { AllegroCheckoutForm, AllegroCredentials } from "../schemas/index";
import {
  mapAllegroToOrderStatus,
  mapAllegroPaymentStatus,
  sumAllegroCodBookedAmount,
} from "./status-mapper";

export interface ParsedStreetLine {
  readonly street: string;
  readonly buildingNumber: string;
  readonly apartmentNumber?: string;
}

/**
 * Parses a combined street line (e.g. "Marszałkowska 12A/4", "ul. Prosta 20 m. 5")
 * into discrete street, buildingNumber, and optional apartmentNumber fields.
 */
export function parsePolishStreetLine(
  rawStreet?: string | null,
): ParsedStreetLine {
  const trimmed = (rawStreet ?? "").trim();
  if (!trimmed) {
    return { street: "Brak ulicy", buildingNumber: "1" };
  }

  const match =
    /^(.+?)\s+(\d+[A-Za-z]?)(?:\s*(?:\/|m\.?|lok\.?)\s*([0-9A-Za-z]+))?$/i.exec(
      trimmed,
    );
  if (!match || !match[1] || !match[2]) {
    return { street: trimmed, buildingNumber: "1" };
  }

  const street = match[1].trim();
  const buildingNumber = match[2].trim();
  const apartmentNumber = match[3]?.trim();

  return {
    street: street || trimmed,
    buildingNumber,
    ...(apartmentNumber ? { apartmentNumber } : {}),
  };
}

function normalizeOptionalString(value?: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function normalizeOptionalIsoTimestamp(
  value?: string | null,
): string | undefined {
  const trimmed = normalizeOptionalString(value);
  if (!trimmed) {
    return undefined;
  }
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) {
    return undefined;
  }
  return new Date(parsedMs).toISOString();
}

function joinPersonalName(
  firstName?: string | null,
  lastName?: string | null,
): string {
  return [firstName?.trim(), lastName?.trim()]
    .filter((part): part is string => Boolean(part && part.length > 0))
    .join(" ");
}

/**
 * Resolves the external creation timestamp for an Allegro checkout form.
 *
 * Allegro's GET /order/checkout-forms root payload only exposes `updatedAt`
 * (last modification time), not a root `createdAt` field. Individual entries
 * in `lineItems` expose `boughtAt` (actual purchase timestamp), which Allegro
 * itself uses for purchase-date sorting (`-lineItems.boughtAt`).
 *
 * We prefer the earliest valid `lineItems[].boughtAt` timestamp so later edits
 * to an older order do not shift its creation time forward. When no line item
 * contains a valid `boughtAt` timestamp (e.g. legacy pre-2019 orders or minimal
 * payloads), we fall back to `form.updatedAt` with the known limitation that
 * `updatedAt` represents last modification time.
 */
export function resolveAllegroExternalCreatedAt(
  form: AllegroCheckoutForm,
): string {
  let earliestTime = Number.POSITIVE_INFINITY;

  for (const item of form.lineItems) {
    const candidate = normalizeOptionalString(item.boughtAt);
    if (!candidate) {
      continue;
    }
    const parsedMs = Date.parse(candidate);
    if (Number.isNaN(parsedMs)) {
      continue;
    }
    if (parsedMs < earliestTime) {
      earliestTime = parsedMs;
    }
  }

  if (Number.isFinite(earliestTime)) {
    return new Date(earliestTime).toISOString();
  }

  return form.updatedAt;
}

export function mapCheckoutFormToOrder(
  credentials: AllegroCredentials,
  form: AllegroCheckoutForm,
): CreateOrderRequest {
  const accountId = credentials.accountId?.trim();
  const integrationId = credentials.integrationId?.trim();
  if (!accountId || !integrationId) {
    throw new Error(
      "Allegro credentials must include accountId and integrationId when mapping orders.",
    );
  }

  const rawDeliveryAddress = form.delivery?.address;
  const buyerPersonalName = joinPersonalName(
    form.buyer.firstName,
    form.buyer.lastName,
  );
  const deliveryPersonalName = joinPersonalName(
    rawDeliveryAddress?.firstName,
    rawDeliveryAddress?.lastName,
  );
  // Keep personal name fields semantically personal (never copy companyName into customerName or deliveryAddress.name).
  const customerName =
    buyerPersonalName || deliveryPersonalName || form.buyer.login;
  const buyerEmail = normalizeOptionalString(form.buyer.email);

  const parsedDeliveryStreet = parsePolishStreetLine(
    rawDeliveryAddress?.street,
  );
  const deliveryAddress: Address = {
    name: deliveryPersonalName || buyerPersonalName || form.buyer.login,
    company:
      normalizeOptionalString(rawDeliveryAddress?.companyName) ??
      normalizeOptionalString(form.buyer.companyName),
    street: parsedDeliveryStreet.street,
    buildingNumber: parsedDeliveryStreet.buildingNumber,
    apartmentNumber: parsedDeliveryStreet.apartmentNumber,
    postalCode:
      normalizeOptionalString(rawDeliveryAddress?.zipCode) ?? "00-000",
    city: normalizeOptionalString(rawDeliveryAddress?.city) ?? "Nieznane",
    countryCode:
      normalizeOptionalString(rawDeliveryAddress?.countryCode) ?? "PL",
    phoneNumber:
      normalizeOptionalString(rawDeliveryAddress?.phoneNumber) ??
      normalizeOptionalString(form.buyer.phoneNumber),
    email: buyerEmail,
  };

  let invoiceAddress: Address | undefined;
  if (form.invoice?.required && form.invoice.address) {
    const inv = form.invoice.address;
    const parsedInvoiceStreet = parsePolishStreetLine(inv.street);
    const naturalPersonName = joinPersonalName(
      inv.naturalPerson?.firstName,
      inv.naturalPerson?.lastName,
    );
    const invoiceCompanyName = normalizeOptionalString(inv.company?.name);
    invoiceAddress = {
      name: naturalPersonName || invoiceCompanyName || customerName,
      company: invoiceCompanyName,
      nip: normalizeOptionalString(inv.company?.taxId),
      street: parsedInvoiceStreet.street,
      buildingNumber: parsedInvoiceStreet.buildingNumber,
      apartmentNumber: parsedInvoiceStreet.apartmentNumber,
      postalCode: normalizeOptionalString(inv.zipCode) ?? "00-000",
      city: normalizeOptionalString(inv.city) ?? "Nieznane",
      countryCode: normalizeOptionalString(inv.countryCode) ?? "PL",
    };
  }

  const totalToPayAmount = normalizeOptionalString(
    form.summary?.totalToPay?.amount,
  );
  const totalToPayCurrency = normalizeOptionalString(
    form.summary?.totalToPay?.currency,
  );
  const totalAmount = Number.parseFloat(totalToPayAmount ?? "0");
  const deliveryCostAmount = normalizeOptionalString(
    form.delivery?.cost?.amount,
  );
  const deliveryCostCurrency = normalizeOptionalString(
    form.delivery?.cost?.currency,
  );
  const paymentType = normalizeOptionalString(form.payment?.type);
  const paidAmount = normalizeOptionalString(form.payment?.paidAmount?.amount);
  const paidCurrency = normalizeOptionalString(
    form.payment?.paidAmount?.currency,
  );
  const codBookedAmount = sumAllegroCodBookedAmount(form.codBookedPayments);
  const codBookedCurrency = normalizeOptionalString(
    form.codBookedPayments?.find((entry) =>
      normalizeOptionalString(entry.paidAmount?.currency),
    )?.paidAmount?.currency,
  );
  const buyerMessage = normalizeOptionalString(form.messageToSeller);
  const dispatchDeadline = normalizeOptionalIsoTimestamp(
    form.delivery?.time?.dispatch?.to,
  );
  const deliveryMethod = normalizeOptionalString(form.delivery?.method?.name);
  const deliveryMethodId = normalizeOptionalString(form.delivery?.method?.id);
  const pickupPointName = normalizeOptionalString(
    form.delivery?.pickupPoint?.name,
  );
  const orderCurrency = totalToPayCurrency ?? "PLN";
  const hasCurrencyMismatch =
    (deliveryCostCurrency !== undefined &&
      deliveryCostCurrency !== orderCurrency) ||
    (paidCurrency !== undefined && paidCurrency !== orderCurrency) ||
    (codBookedCurrency !== undefined && codBookedCurrency !== orderCurrency);

  return {
    accountId,
    integrationId,
    externalOrderId: form.id,
    status: mapAllegroToOrderStatus(form.status, form.fulfillment?.status),
    paymentStatus: mapAllegroPaymentStatus(
      form.payment,
      form.codBookedPayments,
    ),
    customerName,
    customerEmail: buyerEmail ?? "",
    customerPhone: normalizeOptionalString(form.buyer.phoneNumber),
    deliveryAddress,
    invoiceAddress,
    pickupPointId: normalizeOptionalString(form.delivery?.pickupPoint?.id),
    totalGross: Number.isFinite(totalAmount) ? totalAmount : 0,
    currency: orderCurrency,
    items: form.lineItems.map((item) => {
      const unitPriceGross = Number.parseFloat(item.price.amount);
      if (!Number.isFinite(unitPriceGross)) {
        throw new Error(
          `Invalid line item price '${item.price.amount}' on Allegro order '${form.id}'.`,
        );
      }
      return {
        id: crypto.randomUUID(),
        orderId: crypto.randomUUID(),
        sku: normalizeOptionalString(item.offer.external?.id) ?? item.offer.id,
        name: item.offer.name,
        quantity: item.quantity,
        unitPriceGross,
        vatRate: 23,
        metadata: {
          externalOfferId: item.offer.id,
          externalLineItemId: item.id,
        },
      };
    }),
    externalCreatedAt: resolveAllegroExternalCreatedAt(form),
    metadata: {
      buyerLogin: form.buyer.login,
      ...(deliveryMethod ? { deliveryMethod } : {}),
      ...(deliveryMethodId ? { deliveryMethodId } : {}),
      ...(pickupPointName ? { pickupPointName } : {}),
      ...(buyerMessage ? { buyerMessage } : {}),
      ...(dispatchDeadline ? { dispatchDeadline } : {}),
      ...(form.invoice?.required ? { invoiceRequired: true } : {}),
      ...(paymentType ? { paymentType } : {}),
      ...(deliveryCostAmount ? { deliveryCostAmount } : {}),
      ...(deliveryCostCurrency ? { deliveryCostCurrency } : {}),
      ...(totalToPayAmount && !hasCurrencyMismatch
        ? {
            codSettlement: {
              currency: totalToPayCurrency ?? orderCurrency,
              totalDue: totalToPayAmount,
              ...(paidAmount ? { paidAmount } : {}),
              ...(codBookedAmount > 0 ? { codBookedAmount } : {}),
              ...(deliveryCostAmount
                ? { shippingCost: deliveryCostAmount }
                : {}),
            },
          }
        : {}),
      ...(form.fulfillment?.status
        ? { fulfillmentStatus: form.fulfillment.status }
        : {}),
    },
  };
}
