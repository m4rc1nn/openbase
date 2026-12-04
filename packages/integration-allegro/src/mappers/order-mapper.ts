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

function joinPersonalName(
  firstName?: string | null,
  lastName?: string | null,
): string {
  return [firstName?.trim(), lastName?.trim()]
    .filter((part): part is string => Boolean(part && part.length > 0))
    .join(" ");
}

export function mapCheckoutFormToOrder(
  credentials: AllegroCredentials,
  form: AllegroCheckoutForm,
): CreateOrderRequest {
  const accountId = credentials.accountId || crypto.randomUUID();
  const integrationId = credentials.integrationId || crypto.randomUUID();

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

  const totalAmount = Number.parseFloat(
    form.summary?.totalToPay?.amount ?? "0",
  );
  const allegroPaymentType = normalizeOptionalString(form.payment?.type);
  const allegroCodBookedAmount = sumAllegroCodBookedAmount(
    form.codBookedPayments,
  );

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
    currency:
      normalizeOptionalString(form.summary?.totalToPay?.currency) ?? "PLN",
    items: form.lineItems.map((item) => ({
      id: crypto.randomUUID(),
      orderId: crypto.randomUUID(),
      sku: normalizeOptionalString(item.offer.external?.id) ?? item.offer.id,
      name: item.offer.name,
      quantity: item.quantity,
      unitPriceGross: parseFloat(item.price.amount),
      vatRate: 23,
      metadata: {
        externalOfferId: item.offer.id,
        allegroOfferId: item.offer.id,
        allegroLineItemId: item.id,
      },
    })),
    externalCreatedAt: form.updatedAt,
    metadata: {
      allegroBuyerLogin: form.buyer.login,
      allegroDeliveryMethod: normalizeOptionalString(
        form.delivery?.method?.name,
      ),
      ...(allegroPaymentType ? { allegroPaymentType } : {}),
      ...(allegroCodBookedAmount > 0 ? { allegroCodBookedAmount } : {}),
    },
  };
}
