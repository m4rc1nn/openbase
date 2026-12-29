import type { Address, CreateOrderRequest } from "@openbase/contracts";
import type { ErliCredentials, ErliOrder } from "../schemas/index";
import { minorUnitsToDecimalString, minorUnitsToNumber } from "./money";
import { mapErliPaymentStatus, mapErliToOrderStatus } from "./status-mapper";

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

function parseNumericVatRate(taxRate?: string | null): number {
  switch (taxRate?.trim().toUpperCase()) {
    case "TAX_0":
    case "TAX_NP":
    case "TAX_ZW":
      return 0;
    case "TAX_5":
      return 5;
    case "TAX_7":
      return 7;
    case "TAX_8":
      return 8;
    case "TAX_19":
      return 19;
    case "TAX_23":
    default:
      return 23;
  }
}

export function mapErliOrderToCreateOrderRequest(
  credentials: ErliCredentials,
  order: ErliOrder,
): CreateOrderRequest {
  const accountId = credentials.accountId?.trim();
  const integrationId = credentials.integrationId?.trim();
  if (!accountId || !integrationId) {
    throw new Error(
      "Erli credentials must include accountId and integrationId when mapping orders.",
    );
  }

  const rawDelivery = order.user?.deliveryAddress;
  const buyerEmail = normalizeOptionalString(order.user?.email);
  const deliveryPersonalName = joinPersonalName(
    rawDelivery?.firstName,
    rawDelivery?.lastName,
  );
  const customerName = deliveryPersonalName || buyerEmail || order.id;

  const deliveryAddress: Address = rawDelivery
    ? {
        name: customerName,
        company: normalizeOptionalString(rawDelivery.companyName),
        street: rawDelivery.street.trim(),
        buildingNumber: rawDelivery.buildingNumber.trim(),
        apartmentNumber: normalizeOptionalString(rawDelivery.flatNumber),
        postalCode: rawDelivery.zip.trim(),
        city: rawDelivery.city.trim(),
        countryCode: rawDelivery.country.trim().toUpperCase(),
        phoneNumber: normalizeOptionalString(rawDelivery.phone),
        email: buyerEmail,
      }
    : {
        name: customerName,
        street: "Brak ulicy",
        buildingNumber: "1",
        postalCode: "00-000",
        city: "Nieznane",
        countryCode: order.market.trim().toUpperCase() || "PL",
        email: buyerEmail,
      };

  let invoiceAddress: Address | undefined;
  const rawInvoice = order.user?.invoiceAddress;
  if (rawInvoice) {
    const invoicePersonalName = joinPersonalName(
      rawInvoice.firstName,
      rawInvoice.lastName,
    );
    const invoiceCompanyName = normalizeOptionalString(rawInvoice.companyName);
    invoiceAddress = {
      name: invoicePersonalName || invoiceCompanyName || customerName,
      company: invoiceCompanyName,
      nip: normalizeOptionalString(rawInvoice.nip),
      street: rawInvoice.street.trim(),
      buildingNumber: rawInvoice.buildingNumber.trim(),
      apartmentNumber: normalizeOptionalString(rawInvoice.flatNumber),
      postalCode: rawInvoice.zip.trim(),
      city: rawInvoice.city.trim(),
      countryCode: rawInvoice.country.trim().toUpperCase(),
    };
  }

  const orderCurrency = order.currency.trim().toUpperCase();
  const deliveryCostCurrency =
    normalizeOptionalString(order.delivery.currency)?.toUpperCase() ??
    orderCurrency;
  const totalGross = minorUnitsToNumber(order.totalPrice);
  const totalGrossString = minorUnitsToDecimalString(order.totalPrice);
  const deliveryCostAmount = minorUnitsToDecimalString(order.delivery.price);
  const paymentStatus = mapErliPaymentStatus(order);
  const buyerMessage = normalizeOptionalString(order.comment);
  const deliveryMethod = order.delivery.name.trim();
  const deliveryMethodId = order.delivery.typeId.trim();
  const pickupPointId = normalizeOptionalString(
    order.delivery.pickupPlace?.externalId,
  );
  const pickupPointName = normalizeOptionalString(
    order.delivery.pickupPlace?.name,
  );
  const paymentType = order.delivery.cod
    ? "CASH_ON_DELIVERY"
    : (normalizeOptionalString(order.paymentMethod?.methodCode) ?? "ONLINE");
  const hasCurrencyMismatch = deliveryCostCurrency !== orderCurrency;

  return {
    accountId,
    integrationId,
    externalOrderId: order.id,
    status: mapErliToOrderStatus(order.status, order.sellerStatus),
    paymentStatus,
    customerName,
    customerEmail: buyerEmail ?? "",
    customerPhone: normalizeOptionalString(rawDelivery?.phone),
    deliveryAddress,
    invoiceAddress,
    pickupPointId,
    totalGross,
    currency: orderCurrency,
    items: order.items.map((item) => ({
      id: crypto.randomUUID(),
      orderId: crypto.randomUUID(),
      sku: normalizeOptionalString(item.sku) ?? item.externalId,
      ean: normalizeOptionalString(item.ean),
      name: item.name,
      quantity: item.quantity,
      unitPriceGross: minorUnitsToNumber(item.unitPrice),
      vatRate: parseNumericVatRate(item.taxRate),
      metadata: {
        externalOfferId: item.externalId,
        externalLineItemId: String(item.id),
      },
    })),
    externalCreatedAt:
      normalizeOptionalString(order.purchasedAt) ?? order.created,
    metadata: {
      ...(deliveryMethod ? { deliveryMethod } : {}),
      ...(deliveryMethodId ? { deliveryMethodId } : {}),
      ...(pickupPointName ? { pickupPointName } : {}),
      ...(buyerMessage ? { buyerMessage } : {}),
      ...(invoiceAddress ? { invoiceRequired: true } : {}),
      paymentType,
      deliveryCostAmount,
      deliveryCostCurrency,
      ...(!hasCurrencyMismatch
        ? {
            codSettlement: {
              currency: orderCurrency,
              totalDue: totalGrossString,
              ...(paymentStatus === "PAID"
                ? { paidAmount: totalGrossString }
                : {}),
              shippingCost: deliveryCostAmount,
            },
          }
        : {}),
      fulfillmentStatus: order.sellerStatus,
      externalAttributes: {
        market: order.market,
        ...(order.paymentMethod?.methodName
          ? { paymentMethodName: order.paymentMethod.methodName }
          : {}),
      },
    },
  };
}
