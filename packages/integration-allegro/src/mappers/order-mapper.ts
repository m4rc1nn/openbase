import type { CreateOrderRequest, Address } from "@openbase/contracts";
import type { AllegroCheckoutForm, AllegroCredentials } from "../schemas/index";
import {
  mapAllegroToOrderStatus,
  mapAllegroPaymentStatus,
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

export interface ParsedStreetLine {
  readonly street: string;
  readonly buildingNumber: string;
  readonly apartmentNumber?: string;
}

/**
 * Parses a combined street line (e.g. "Marszałkowska 12A/4", "ul. Prosta 20 m. 5")
 * into discrete street, buildingNumber, and optional apartmentNumber fields.
 */
export function parsePolishStreetLine(rawStreet?: string | null): ParsedStreetLine {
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

export function mapCheckoutFormToOrder(
  credentials: AllegroCredentials,
  form: AllegroCheckoutForm,
): CreateOrderRequest {
  const accountId = credentials.accountId || crypto.randomUUID();
  const integrationId = credentials.integrationId || crypto.randomUUID();

  const buyerFullName =
    `${form.buyer.firstName} ${form.buyer.lastName}`.trim() || form.buyer.login;

  const rawDeliveryAddress = form.delivery?.address;
  const parsedDeliveryStreet = parsePolishStreetLine(
    rawDeliveryAddress?.street,
  );
  const parsedDeliveryStreet = parsePolishStreetLine(rawDeliveryAddress?.street);
  const deliveryAddress: Address = {
    name:
      `${rawDeliveryAddress?.firstName || form.buyer.firstName} ${
        rawDeliveryAddress?.lastName || form.buyer.lastName
      }`.trim() || buyerFullName,
    company:
      rawDeliveryAddress?.companyName || form.buyer.companyName || undefined,
    street: parsedDeliveryStreet.street,
    buildingNumber: parsedDeliveryStreet.buildingNumber,
    apartmentNumber: parsedDeliveryStreet.apartmentNumber,
    postalCode: rawDeliveryAddress?.zipCode || "00-000",
    city: rawDeliveryAddress?.city || "Nieznane",
    countryCode: rawDeliveryAddress?.countryCode || "PL",
    phoneNumber:
      rawDeliveryAddress?.phoneNumber || form.buyer.phoneNumber || undefined,
    email: form.buyer.email,
  };

  let invoiceAddress: Address | undefined;
  if (form.invoice?.required && form.invoice.address) {
    const inv = form.invoice.address;
    const parsedInvoiceStreet = parsePolishStreetLine(inv.street);
    const naturalPersonName = inv.naturalPerson
      ? `${inv.naturalPerson.firstName} ${inv.naturalPerson.lastName}`.trim()
      : "";
    invoiceAddress = {
      name: inv.company?.name || naturalPersonName || buyerFullName,
      company: inv.company?.name,
      nip: inv.company?.taxId,
      street: parsedInvoiceStreet.street,
      buildingNumber: parsedInvoiceStreet.buildingNumber,
      apartmentNumber: parsedInvoiceStreet.apartmentNumber,
      postalCode: inv.zipCode,
      city: inv.city,
      countryCode: inv.countryCode || "PL",
    };
  }

  return {
    accountId,
    integrationId,
    externalOrderId: form.id,
    status: mapAllegroToOrderStatus(form.status),
    paymentStatus: mapAllegroPaymentStatus(form.payment),
    customerName: buyerFullName,
    customerEmail: form.buyer.email,
    customerPhone: form.buyer.phoneNumber ?? undefined,
    deliveryAddress,
    invoiceAddress,
    pickupPointId: form.delivery?.pickupPoint?.id,
    totalGross: parseFloat(form.summary.totalToPay.amount),
    currency: form.summary.totalToPay.currency || "PLN",
    items: form.lineItems.map((item) => ({
      id: crypto.randomUUID(),
      orderId: crypto.randomUUID(),
      sku: item.offer.external?.id || item.offer.id,
      name: item.offer.name,
      quantity: item.quantity,
      unitPriceGross: parseFloat(item.price.amount),
      vatRate: 23,
      metadata: {
        allegroOfferId: item.offer.id,
        allegroLineItemId: item.id,
      },
    })),
    externalCreatedAt: form.updatedAt,
    metadata: {
      allegroBuyerLogin: form.buyer.login,
      allegroDeliveryMethod: form.delivery?.method?.name,
    },
  };
}
