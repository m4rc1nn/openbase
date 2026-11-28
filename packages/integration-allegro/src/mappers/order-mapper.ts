import type { CreateOrderRequest, Address } from "@openbase/contracts";
import type { AllegroCheckoutForm, AllegroCredentials } from "../schemas/index";
import {
  mapAllegroToOrderStatus,
  mapAllegroPaymentStatus,
} from "./status-mapper";

export function mapCheckoutFormToOrder(
  credentials: AllegroCredentials,
  form: AllegroCheckoutForm,
): CreateOrderRequest {
  const accountId = credentials.accountId || crypto.randomUUID();
  const integrationId = credentials.integrationId || crypto.randomUUID();

  const rawDeliveryAddress = form.delivery?.address;
  const deliveryAddress: Address = {
    name: `${rawDeliveryAddress?.firstName || form.buyer.firstName} ${
      rawDeliveryAddress?.lastName || form.buyer.lastName
    }`.trim(),
    company:
      rawDeliveryAddress?.companyName || form.buyer.companyName || undefined,
    street: rawDeliveryAddress?.street || "Brak ulicy",
    buildingNumber: "1",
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
    invoiceAddress = {
      name:
        inv.company?.name ||
        `${inv.naturalPerson?.firstName} ${inv.naturalPerson?.lastName}`,
      company: inv.company?.name,
      nip: inv.company?.taxId,
      street: inv.street,
      buildingNumber: "1",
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
    customerName:
      `${form.buyer.firstName} ${form.buyer.lastName}`.trim() ||
      form.buyer.login,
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
