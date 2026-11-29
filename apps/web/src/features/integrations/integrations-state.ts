import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  validateAllegroCredentials,
  validateInPostCredentials,
  type CreateIntegrationRequest,
  type Integration,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { isApiProblemError, isRecord } from "@/lib/api/errors";

export type ProviderPresetMode = "ALLEGRO" | "INPOST" | "CUSTOM";

export type CredentialFieldKey =
  | "name"
  | "customProvider"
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
  | "senderCountryCode";

export type IntegrationValidationCode =
  | "required"
  | "providerRequired"
  | "invalidUrl"
  | "invalidJson"
  | "jsonNotObject"
  | "jsonEmptyObject";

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
}

export function resolveProviderMode(provider: string): ProviderPresetMode {
  const normalized = provider.trim().toUpperCase();
  if (normalized === CoreIntegrationProvider.ALLEGRO) {
    return "ALLEGRO";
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
    };
  }

  const providerMode = resolveProviderMode(integration.provider);
  const sandboxValue =
    isRecord(integration.config) && integration.config["sandbox"] === true;
  const rawSender =
    isRecord(integration.config) &&
    isRecord(integration.config["senderAddress"])
      ? integration.config["senderAddress"]
      : undefined;
  const readSenderString = (key: string, fallback = ""): string =>
    rawSender && typeof rawSender[key] === "string" ? rawSender[key] : fallback;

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
    senderName: readSenderString("name"),
    senderStreet: readSenderString("street"),
    senderBuildingNumber: readSenderString("buildingNumber"),
    senderPostalCode: readSenderString("postalCode"),
    senderCity: readSenderString("city"),
    senderCountryCode: readSenderString("countryCode", "PL"),
    senderPhoneNumber: readSenderString("phoneNumber"),
    senderEmail: readSenderString("email"),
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

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function buildCredentialsPayload(values: IntegrationFormValues):
  | {
      readonly valid: true;
      readonly credentials: Record<string, unknown>;
    }
  | {
      readonly valid: false;
      readonly errors: IntegrationFieldErrors;
    } {
  if (values.providerMode === "ALLEGRO") {
    const clientId = values.clientId.trim();
    const clientSecret = values.clientSecret.trim();
    const accessToken = values.accessToken.trim();
    const refreshToken = values.refreshToken.trim();
    const webhookSecret = values.webhookSecret.trim();
    const baseUrl = values.baseUrl.trim();

    if (baseUrl.length > 0 && !isValidHttpUrl(baseUrl)) {
      return { valid: false, errors: { baseUrl: "invalidUrl" } };
    }

    const candidate = {
      accessToken,
      ...(refreshToken.length > 0 ? { refreshToken } : {}),
      ...(clientId.length > 0 ? { clientId } : {}),
      ...(clientSecret.length > 0 ? { clientSecret } : {}),
      ...(webhookSecret.length > 0 ? { webhookSecret } : {}),
      ...(baseUrl.length > 0 ? { baseUrl } : {}),
    };

    const validation = validateAllegroCredentials(candidate);
    if (!validation.valid) {
      const errors: IntegrationFieldErrors = {};
      for (const issue of validation.errors) {
        if (issue.field === "accessToken") {
          errors.accessToken = "required";
        } else if (issue.field === "webhookSecret") {
          errors.webhookSecret = "required";
        } else if (issue.field === "baseUrl") {
          errors.baseUrl = "invalidUrl";
        }
      }
      return { valid: false, errors };
    }

    return {
      valid: true,
      credentials: { ...validation.value },
    };
  }

  if (values.providerMode === "INPOST") {
    const organizationId = values.organizationId.trim();
    const token = values.apiToken.trim();
    const webhookSecret = values.webhookSecret.trim();
    const baseUrl = values.baseUrl.trim();

    if (baseUrl.length > 0 && !isValidHttpUrl(baseUrl)) {
      return { valid: false, errors: { baseUrl: "invalidUrl" } };
    }

    const candidate = {
      organizationId,
      token,
      ...(webhookSecret.length > 0 ? { webhookSecret } : {}),
      ...(baseUrl.length > 0 ? { baseUrl } : {}),
    };

    const validation = validateInPostCredentials(candidate);
    if (!validation.valid) {
      const errors: IntegrationFieldErrors = {};
      for (const issue of validation.errors) {
        if (issue.field === "organizationId") {
          errors.organizationId = "required";
        } else if (issue.field === "token") {
          errors.apiToken = "required";
        } else if (issue.field === "webhookSecret") {
          errors.webhookSecret = "required";
        } else if (issue.field === "baseUrl") {
          errors.baseUrl = "invalidUrl";
        }
      }
      return { valid: false, errors };
    }

    return {
      valid: true,
      credentials: { ...validation.value },
    };
  }

  const trimmedJson = values.customCredentialsJson.trim();
  if (trimmedJson.length === 0) {
    return {
      valid: false,
      errors: { customCredentialsJson: "required" },
    };
  }

  const parsed = parseJsonObject(trimmedJson, true);
  if (!parsed.ok) {
    return {
      valid: false,
      errors: { customCredentialsJson: parsed.code },
    };
  }

  return { valid: true, credentials: parsed.value };
}

export function buildIntegrationConfig(
  values: IntegrationFormValues,
  existingConfig?: Record<string, unknown>,
):
  | { readonly valid: true; readonly config: Record<string, unknown> }
  | { readonly valid: false; readonly errors: IntegrationFieldErrors } {
  if (values.providerMode === "CUSTOM") {
    const trimmed = values.customConfigJson.trim();
    if (trimmed.length === 0) {
      return { valid: true, config: {} };
    }
    const parsed = parseJsonObject(trimmed, false);
    if (!parsed.ok) {
      return {
        valid: false,
        errors: { customConfigJson: parsed.code },
      };
    }
    return { valid: true, config: parsed.value };
  }

  const baseConfig = isRecord(existingConfig) ? existingConfig : {};
  if (values.providerMode === "INPOST") {
    const senderName = values.senderName.trim();
    const senderStreet = values.senderStreet.trim();
    const senderBuildingNumber = values.senderBuildingNumber.trim();
    const senderPostalCode = values.senderPostalCode.trim();
    const senderCity = values.senderCity.trim();
    const senderCountryCode = values.senderCountryCode.trim().toUpperCase();
    const senderPhoneNumber = values.senderPhoneNumber.trim();
    const senderEmail = values.senderEmail.trim();

    const hasAnySenderInput =
      senderName.length > 0 ||
      senderStreet.length > 0 ||
      senderBuildingNumber.length > 0 ||
      senderPostalCode.length > 0 ||
      senderCity.length > 0 ||
      senderPhoneNumber.length > 0 ||
      senderEmail.length > 0;

    if (hasAnySenderInput) {
      const senderErrors: IntegrationFieldErrors = {};
      if (senderName.length === 0) senderErrors.senderName = "required";
      if (senderStreet.length === 0) senderErrors.senderStreet = "required";
      if (senderBuildingNumber.length === 0)
        senderErrors.senderBuildingNumber = "required";
      if (senderPostalCode.length === 0)
        senderErrors.senderPostalCode = "required";
      if (senderCity.length === 0) senderErrors.senderCity = "required";
      if (senderCountryCode.length !== 2)
        senderErrors.senderCountryCode = "required";

      if (Object.keys(senderErrors).length > 0) {
        return { valid: false, errors: senderErrors };
      }

      return {
        valid: true,
        config: {
          ...baseConfig,
          sandbox: values.sandbox,
          senderAddress: {
            name: senderName,
            street: senderStreet,
            buildingNumber: senderBuildingNumber,
            postalCode: senderPostalCode,
            city: senderCity,
            countryCode: senderCountryCode,
            ...(senderPhoneNumber.length > 0
              ? { phoneNumber: senderPhoneNumber }
              : {}),
            ...(senderEmail.length > 0 ? { email: senderEmail } : {}),
          },
        },
      };
    }
  }

  return {
    valid: true,
    config: {
      ...baseConfig,
      sandbox: values.sandbox,
    },
  };
}

export function validateAndBuildCreateIntegrationPayload(
  values: IntegrationFormValues,
):
  | { readonly valid: true; readonly payload: CreateIntegrationRequest }
  | { readonly valid: false; readonly errors: IntegrationFieldErrors } {
  let errors: IntegrationFieldErrors = {};
  const trimmedName = values.name.trim();
  if (trimmedName.length === 0) {
    errors = { ...errors, name: "required" };
  }

  const provider =
    values.providerMode === "CUSTOM"
      ? values.customProvider.trim().toUpperCase()
      : values.providerMode;

  if (values.providerMode === "CUSTOM" && provider.length === 0) {
    errors = { ...errors, customProvider: "providerRequired" };
  }

  const credsResult = buildCredentialsPayload(values);
  if (!credsResult.valid) {
    errors = { ...errors, ...credsResult.errors };
  }

  const configResult = buildIntegrationConfig(values);
  if (!configResult.valid) {
    errors = { ...errors, ...configResult.errors };
  }

  if (
    Object.keys(errors).length > 0 ||
    !credsResult.valid ||
    !configResult.valid
  ) {
    return { valid: false, errors };
  }

  const resolvedType =
    values.providerMode === "CUSTOM"
      ? values.type
      : defaultTypeForProviderMode(values.providerMode);

  return {
    valid: true,
    payload: {
      name: trimmedName,
      type: resolvedType,
      provider,
      credentials: credsResult.credentials,
      config: configResult.config,
    },
  };
}

export function validateAndBuildUpdateIntegrationPayload(
  values: IntegrationFormValues,
  existing: Integration,
):
  | { readonly valid: true; readonly payload: UpdateIntegrationRequest }
  | { readonly valid: false; readonly errors: IntegrationFieldErrors } {
  let errors: IntegrationFieldErrors = {};
  const trimmedName = values.name.trim();
  if (trimmedName.length === 0) {
    errors = { ...errors, name: "required" };
  }

  const configResult = buildIntegrationConfig(values, existing.config);
  if (!configResult.valid) {
    errors = { ...errors, ...configResult.errors };
  }

  let rotatedCredentials: Record<string, unknown> | undefined;
  const shouldAttemptRotation =
    values.rotateCredentials || hasAnyCredentialInput(values);

  if (shouldAttemptRotation) {
    if (values.rotateCredentials && !hasAnyCredentialInput(values)) {
      const credsResult = buildCredentialsPayload(values);
      if (!credsResult.valid) {
        errors = { ...errors, ...credsResult.errors };
      }
    } else if (hasAnyCredentialInput(values)) {
      const credsResult = buildCredentialsPayload(values);
      if (!credsResult.valid) {
        errors = { ...errors, ...credsResult.errors };
      } else {
        rotatedCredentials = credsResult.credentials;
      }
    }
  }

  if (Object.keys(errors).length > 0 || !configResult.valid) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    payload: {
      name: trimmedName,
      status: values.status,
      config: configResult.config,
      ...(rotatedCredentials !== undefined
        ? { credentials: rotatedCredentials }
        : {}),
    },
  };
}

export function isIntegrationsPermissionDenied(error: Error | null): boolean {
  return isApiProblemError(error) && error.status === 403;
}
