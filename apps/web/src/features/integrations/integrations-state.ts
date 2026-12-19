import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  type Integration,
} from "@openbase/contracts";
import { isApiProblemError, isRecord } from "@/lib/api/errors";

export type ProviderPresetMode =
  "ALLEGRO" | "ALLEGRO_WZA" | "INPOST" | "CUSTOM";

export type CredentialFieldKey =
  | "name"
  | "customProvider"
  | "linkedMarketplaceIntegrationId"
  | "clientId"
  | "clientSecret"
  | "accessToken"
  | "organizationId"
  | "apiToken"
  | "baseUrl"
  | "webhookSecret"
  | "customCredentialsJson"
  | "customConfigJson"
  | "senderName"
  | "senderStreet"
  | "senderBuildingNumber"
  | "senderPostalCode"
  | "senderCity"
  | "senderCountryCode"
  | "pickupName"
  | "pickupStreet"
  | "pickupBuildingNumber"
  | "pickupPostalCode"
  | "pickupCity"
  | "pickupCountryCode"
  | "codIban"
  | "defaultAdditionalPropertiesJson";

export type IntegrationValidationCode =
  | "required"
  | "providerRequired"
  | "invalidUrl"
  | "invalidIban"
  | "invalidJson"
  | "jsonNotObject"
  | "jsonEmptyObject"
  | "jsonValuesMustBeStrings";

export type IntegrationFieldErrors = Partial<
  Record<CredentialFieldKey, IntegrationValidationCode>
>;

export interface IntegrationFormValues {
  readonly name: string;
  readonly type: IntegrationType;
  readonly providerMode: ProviderPresetMode;
  readonly customProvider: string;
  readonly status: IntegrationStatus;
  readonly rotateCredentials: boolean;
  readonly linkedMarketplaceIntegrationId: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly organizationId: string;
  readonly apiToken: string;
  readonly baseUrl: string;
  readonly webhookSecret: string;
  readonly customCredentialsJson: string;
  readonly sandbox: boolean;
  readonly customConfigJson: string;
  readonly senderName: string;
  readonly senderStreet: string;
  readonly senderBuildingNumber: string;
  readonly senderPostalCode: string;
  readonly senderCity: string;
  readonly senderCountryCode: string;
  readonly senderPhoneNumber: string;
  readonly senderEmail: string;
  readonly useSamePickupAddress: boolean;
  readonly pickupName: string;
  readonly pickupStreet: string;
  readonly pickupBuildingNumber: string;
  readonly pickupPostalCode: string;
  readonly pickupCity: string;
  readonly pickupCountryCode: string;
  readonly pickupPhoneNumber: string;
  readonly pickupEmail: string;
  readonly codIban: string;
  readonly codOwnerName: string;
  readonly wzaCredentialsId: string;
  readonly textOnLabelTemplate: string;
  readonly defaultAdditionalServicesText: string;
  readonly defaultAdditionalPropertiesJson: string;
}

export function resolveProviderMode(provider: string): ProviderPresetMode {
  const normalized = provider.trim().toUpperCase();
  if (normalized === CoreIntegrationProvider.ALLEGRO) {
    return "ALLEGRO";
  }
  if (normalized === CoreIntegrationProvider.ALLEGRO_WZA) {
    return "ALLEGRO_WZA";
  }
  if (normalized === CoreIntegrationProvider.INPOST) {
    return "INPOST";
  }
  return "CUSTOM";
}

export function defaultTypeForProviderMode(
  mode: ProviderPresetMode,
): IntegrationType {
  switch (mode) {
    case "ALLEGRO":
      return IntegrationType.MARKETPLACE;
    case "ALLEGRO_WZA":
    case "INPOST":
      return IntegrationType.COURIER;
    case "CUSTOM":
      return IntegrationType.MARKETPLACE;
  }
}

export function createInitialIntegrationFormValues(
  integration: Integration | null,
): IntegrationFormValues {
  if (!integration) {
    return {
      name: "",
      type: IntegrationType.MARKETPLACE,
      providerMode: "ALLEGRO",
      customProvider: "",
      status: IntegrationStatus.ACTIVE,
      rotateCredentials: true,
      linkedMarketplaceIntegrationId: "",
      clientId: "",
      clientSecret: "",
      accessToken: "",
      refreshToken: "",
      organizationId: "",
      apiToken: "",
      baseUrl: "",
      webhookSecret: "",
      customCredentialsJson: '{\n  "apiKey": ""\n}',
      sandbox: false,
      customConfigJson: "{}",
      senderName: "",
      senderStreet: "",
      senderBuildingNumber: "",
      senderPostalCode: "",
      senderCity: "",
      senderCountryCode: "PL",
      senderPhoneNumber: "",
      senderEmail: "",
      useSamePickupAddress: true,
      pickupName: "",
      pickupStreet: "",
      pickupBuildingNumber: "",
      pickupPostalCode: "",
      pickupCity: "",
      pickupCountryCode: "PL",
      pickupPhoneNumber: "",
      pickupEmail: "",
      codIban: "",
      codOwnerName: "",
      wzaCredentialsId: "",
      textOnLabelTemplate: "",
      defaultAdditionalServicesText: "",
      defaultAdditionalPropertiesJson: "",
    };
  }

  const providerMode = resolveProviderMode(integration.provider);
  const cfg = isRecord(integration.config) ? integration.config : {};
  const sandboxValue = cfg["sandbox"] === true;
  const rawSender = isRecord(cfg["senderAddress"])
    ? cfg["senderAddress"]
    : undefined;
  const rawPickup = isRecord(cfg["defaultPickupAddress"])
    ? cfg["defaultPickupAddress"]
    : undefined;
  const readAddrString = (
    source: Record<string, unknown> | undefined,
    key: string,
    fallback = "",
  ): string =>
    source && typeof source[key] === "string" ? source[key] : fallback;

  const rawServices = Array.isArray(cfg["defaultAdditionalServices"])
    ? cfg["defaultAdditionalServices"].filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  const rawProps = isRecord(cfg["defaultAdditionalProperties"])
    ? cfg["defaultAdditionalProperties"]
    : undefined;

  let customConfigJson: string;
  try {
    customConfigJson = JSON.stringify(integration.config ?? {}, null, 2);
  } catch {
    customConfigJson = "{}";
  }

  return {
    name: integration.name,
    type: integration.type,
    providerMode,
    customProvider: providerMode === "CUSTOM" ? integration.provider : "",
    status: integration.status,
    rotateCredentials: false,
    linkedMarketplaceIntegrationId:
      typeof integration.parentIntegrationId === "string" &&
      integration.parentIntegrationId.trim().length > 0
        ? integration.parentIntegrationId.trim()
        : typeof cfg["linkedMarketplaceIntegrationId"] === "string"
          ? cfg["linkedMarketplaceIntegrationId"]
          : "",
    clientId: "",
    clientSecret: "",
    accessToken: "",
    refreshToken: "",
    organizationId: "",
    apiToken: "",
    baseUrl: "",
    webhookSecret: "",
    customCredentialsJson: "",
    sandbox: sandboxValue,
    customConfigJson,
    senderName: readAddrString(rawSender, "name"),
    senderStreet: readAddrString(rawSender, "street"),
    senderBuildingNumber: readAddrString(rawSender, "buildingNumber"),
    senderPostalCode: readAddrString(rawSender, "postalCode"),
    senderCity: readAddrString(rawSender, "city"),
    senderCountryCode: readAddrString(rawSender, "countryCode", "PL"),
    senderPhoneNumber: readAddrString(rawSender, "phoneNumber"),
    senderEmail: readAddrString(rawSender, "email"),
    useSamePickupAddress: !rawPickup,
    pickupName: readAddrString(rawPickup, "name"),
    pickupStreet: readAddrString(rawPickup, "street"),
    pickupBuildingNumber: readAddrString(rawPickup, "buildingNumber"),
    pickupPostalCode: readAddrString(rawPickup, "postalCode"),
    pickupCity: readAddrString(rawPickup, "city"),
    pickupCountryCode: readAddrString(rawPickup, "countryCode", "PL"),
    pickupPhoneNumber: readAddrString(rawPickup, "phoneNumber"),
    pickupEmail: readAddrString(rawPickup, "email"),
    codIban: typeof cfg["codIban"] === "string" ? cfg["codIban"] : "",
    codOwnerName:
      typeof cfg["codOwnerName"] === "string" ? cfg["codOwnerName"] : "",
    wzaCredentialsId:
      typeof cfg["wzaCredentialsId"] === "string"
        ? cfg["wzaCredentialsId"]
        : "",
    textOnLabelTemplate:
      typeof cfg["textOnLabelTemplate"] === "string"
        ? cfg["textOnLabelTemplate"]
        : "",
    defaultAdditionalServicesText: rawServices.join(", "),
    defaultAdditionalPropertiesJson: rawProps
      ? JSON.stringify(rawProps, null, 2)
      : "",
  };
}

export function parseJsonObject(
  raw: string,
  requireNonEmpty: boolean,
):
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | {
      readonly ok: false;
      readonly code: "invalidJson" | "jsonNotObject" | "jsonEmptyObject";
    } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, code: "invalidJson" };
  }

  if (!isRecord(parsed)) {
    return { ok: false, code: "jsonNotObject" };
  }

  if (requireNonEmpty && Object.keys(parsed).length === 0) {
    return { ok: false, code: "jsonEmptyObject" };
  }

  return { ok: true, value: parsed };
}

export function hasAnyCredentialInput(values: IntegrationFormValues): boolean {
  return (
    values.accessToken.trim().length > 0 ||
    values.refreshToken.trim().length > 0 ||
    values.organizationId.trim().length > 0 ||
    values.apiToken.trim().length > 0 ||
    values.baseUrl.trim().length > 0 ||
    values.webhookSecret.trim().length > 0 ||
    values.customCredentialsJson.trim().length > 0
  );
}

export function isIntegrationsPermissionDenied(error: Error | null): boolean {
  return isApiProblemError(error) && error.status === 403;
}

export {
  buildCredentialsPayload,
  buildIntegrationConfig,
  validateAndBuildCreateIntegrationPayload,
  validateAndBuildUpdateIntegrationPayload,
} from "./integration-payload-builders";
