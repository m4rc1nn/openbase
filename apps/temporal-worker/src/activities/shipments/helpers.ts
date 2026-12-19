import { createHash } from "node:crypto";
import { ApplicationFailure } from "@temporalio/activity";
import { sanitizeErrorMessage } from "@openbase/security";
import { AddressSchema, LabelFormat, type Address } from "@openbase/contracts";
import {
  AllegroApiError,
  toAllegroWzaAddressParty,
  type AllegroDeliveryOption,
  type AllegroWzaAddressParty,
  type AllegroWzaPackageSpec,
} from "@openbase/integration-allegro";
import type { shipments } from "@openbase/database";
import { createSchemaValidator, isRecord } from "@openbase/integrations-core";
import type { CourierPackageInput, CourierShipmentResult } from "./types";

const addressValidator = createSchemaValidator(AddressSchema);

const LABEL_FORMATS: ReadonlySet<unknown> = new Set(Object.values(LabelFormat));

function isLabelFormat(value: unknown): value is LabelFormat {
  return LABEL_FORMATS.has(value);
}

const FALLBACK_SENDER_ADDRESS: Address = {
  name: "OpenBase Warehouse",
  company: "OpenBase Warehouse",
  street: "Magazynowa",
  buildingNumber: "10",
  postalCode: "00-001",
  city: "Warszawa",
  countryCode: "PL",
  phoneNumber: "+48123456789",
  email: "warehouse@openbase.local",
};

export function resolveSenderAddress(
  config: Record<string, unknown>,
  isProduction: boolean = process.env.NODE_ENV === "production",
): Address {
  if (addressValidator.check(config.senderAddress)) {
    return config.senderAddress;
  }
  if (config.sandbox === true || !isProduction) {
    return FALLBACK_SENDER_ADDRESS;
  }
  throw ApplicationFailure.nonRetryable(
    "Courier integration is missing a valid config.senderAddress for production shipments.",
    "MissingSenderAddressError",
  );
}

export function toDeterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function isAllegroCommandAlreadyExistsError(err: unknown): boolean {
  if (!(err instanceof AllegroApiError)) {
    return false;
  }
  if (err.status !== 400 && err.status !== 409) {
    return false;
  }
  const msg = err.message.toLowerCase();
  return (
    msg.includes("już istnieje") ||
    msg.includes("juz istnieje") ||
    msg.includes("already exists")
  );
}

export function formatStreetWithNumber(address: Address): string {
  return address.apartmentNumber
    ? `${address.street} ${address.buildingNumber}/${address.apartmentNumber}`
    : `${address.street} ${address.buildingNumber}`;
}

export function toWzaPackageSpec(
  pkg: CourierPackageInput,
  fallbackTextOnLabel?: string,
): AllegroWzaPackageSpec {
  const textOnLabel = pkg.textOnLabel?.trim() || fallbackTextOnLabel;
  return {
    type: pkg.type ?? "PACKAGE",
    weight: {
      value: pkg.weightKg.toFixed(2),
      unit: "KILOGRAMS",
    },
    length: {
      value: String(Math.max(1, Math.round(pkg.lengthMm / 10))),
      unit: "CENTIMETER",
    },
    width: {
      value: String(Math.max(1, Math.round(pkg.widthMm / 10))),
      unit: "CENTIMETER",
    },
    height: {
      value: String(Math.max(1, Math.round(pkg.heightMm / 10))),
      unit: "CENTIMETER",
    },
    ...(textOnLabel ? { textOnLabel } : {}),
  };
}

export function resolveOptionMethodId(
  opt: AllegroDeliveryOption,
): string | null {
  return opt.deliveryMethodId ?? opt.id?.deliveryMethodId ?? null;
}

export function resolveOptionCredentialsId(
  opt: AllegroDeliveryOption,
): string | null {
  return opt.credentialsId ?? opt.id?.credentialsId ?? null;
}

export function resolveWzaSenderParty(
  wzaConfig: Record<string, unknown>,
  suggestedSender:
    | {
        readonly name?: string | null;
        readonly company?: string | null;
        readonly street?: string | null;
        readonly postCode?: string | null;
        readonly postalCode?: string | null;
        readonly city?: string | null;
        readonly countryCode?: string | null;
        readonly email?: string | null;
        readonly phone?: string | null;
      }
    | null
    | undefined,
): AllegroWzaAddressParty {
  if (addressValidator.check(wzaConfig["senderAddress"])) {
    return toAllegroWzaAddressParty(wzaConfig["senderAddress"]);
  }
  if (suggestedSender && suggestedSender.street && suggestedSender.city) {
    return {
      name:
        suggestedSender.name?.trim() ||
        suggestedSender.company?.trim() ||
        FALLBACK_SENDER_ADDRESS.name,
      ...(suggestedSender.company?.trim()
        ? { company: suggestedSender.company.trim() }
        : {}),
      street: suggestedSender.street.trim(),
      postalCode:
        suggestedSender.postCode?.trim() ||
        suggestedSender.postalCode?.trim() ||
        FALLBACK_SENDER_ADDRESS.postalCode,
      city: suggestedSender.city.trim(),
      countryCode: suggestedSender.countryCode?.trim() || "PL",
      email: suggestedSender.email?.trim() || "warehouse@openbase.local",
      phone: suggestedSender.phone?.trim() || "+48123456789",
    };
  }
  return toAllegroWzaAddressParty(resolveSenderAddress(wzaConfig));
}

export function filterValidAdditionalServices(
  configured: unknown,
  suggested: readonly string[] | null | undefined,
  option: AllegroDeliveryOption | undefined,
): string[] {
  const allowedIds = new Set(
    (option?.additionalServices ?? []).map((svc) => svc.id),
  );
  const merged = new Set<string>(suggested ?? []);
  if (Array.isArray(configured)) {
    for (const item of configured) {
      if (typeof item === "string" && item.trim().length > 0) {
        const trimmed = item.trim();
        if (allowedIds.size === 0 || allowedIds.has(trimmed)) {
          merged.add(trimmed);
        }
      }
    }
  }
  return Array.from(merged);
}

export function filterValidAdditionalProperties(
  configured: unknown,
  suggested: Readonly<Record<string, string>> | null | undefined,
  option: AllegroDeliveryOption | undefined,
): Record<string, string> {
  const optionProps = new Map(
    (option?.additionalProperties ?? []).map((prop) => [prop.id, prop]),
  );
  const result: Record<string, string> = { ...(suggested ?? {}) };
  if (isRecord(configured)) {
    for (const [key, value] of Object.entries(configured)) {
      if (typeof value !== "string" || value.trim().length === 0) {
        continue;
      }
      const propMeta = optionProps.get(key);
      if (!propMeta) {
        continue;
      }
      const allowedValues = propMeta.options ?? [];
      if (allowedValues.length > 0 && !allowedValues.includes(value)) {
        continue;
      }
      result[key] = value;
    }
  }
  return result;
}

export function mapExistingShipmentToResult(
  existing: typeof shipments.$inferSelect,
): CourierShipmentResult {
  const existingMeta = isRecord(existing.metadata) ? existing.metadata : {};
  const existingSource =
    existingMeta["source"] === "ALLEGRO_EXISTING" ||
    existingMeta["source"] === "ALLEGRO_WZA"
      ? existingMeta["source"]
      : "DIRECT_COURIER";
  const existingCreatedIds = Array.isArray(existingMeta["createdShipmentIds"])
    ? existingMeta["createdShipmentIds"].filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      )
    : [existing.externalShipmentId];
  return {
    shipmentRecordId: existing.id,
    shipmentId: existing.externalShipmentId,
    trackingNumber: existing.trackingNumber,
    trackingUrl: existing.trackingUrl ?? "",
    carrier: existing.carrier,
    labelFormat: isLabelFormat(existing.labelFormat)
      ? existing.labelFormat
      : null,
    source: existingSource,
    createdByOperation: existingSource !== "ALLEGRO_EXISTING",
    createdShipmentIds:
      existingSource === "ALLEGRO_EXISTING" ? [] : existingCreatedIds,
  };
}

export function sanitizeDispatchFailureMessage(rawMessage: string): string {
  const firstLine = rawMessage.split(/\r?\n/, 1)[0] ?? "";
  return sanitizeErrorMessage(
    firstLine,
    "Shipment label creation failed.",
    500,
  );
}
