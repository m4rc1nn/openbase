import {
  IntegrationStatus,
  IntegrationType,
  isValidIbanSyntax,
  type Address,
  type CreateIntegrationRequest,
  type Integration,
  type ProviderAuthMode,
  type ProviderField,
  type ProviderManifest,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { isApiProblemError } from "@/lib/api/errors";

export const CUSTOM_PROVIDER_ID = "__CUSTOM__";

export type FieldValue = string | boolean | readonly string[] | AddressDraft;

export interface AddressDraft {
  readonly name: string;
  readonly company: string;
  readonly street: string;
  readonly buildingNumber: string;
  readonly apartmentNumber: string;
  readonly postalCode: string;
  readonly city: string;
  readonly countryCode: string;
  readonly phoneNumber: string;
  readonly email: string;
}

export interface DeclarativeFormState {
  readonly providerId: string;
  readonly customProvider: string;
  readonly type: IntegrationType;
  readonly name: string;
  readonly status: IntegrationStatus;
  readonly authMode: ProviderAuthMode;
  readonly fieldValues: Readonly<Record<string, FieldValue>>;
  readonly customCredentialsJson: string;
  readonly customConfigJson: string;
}

export function createEmptyAddressDraft(): AddressDraft {
  return {
    name: "",
    company: "",
    street: "",
    buildingNumber: "",
    apartmentNumber: "",
    postalCode: "",
    city: "",
    countryCode: "PL",
    phoneNumber: "",
    email: "",
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readAddressDraft(raw: unknown): AddressDraft {
  if (!isPlainRecord(raw)) {
    return createEmptyAddressDraft();
  }
  const str = (key: string) => (typeof raw[key] === "string" ? raw[key] : "");
  return {
    name: str("name"),
    company: str("company"),
    street: str("street"),
    buildingNumber: str("buildingNumber"),
    apartmentNumber: str("apartmentNumber"),
    postalCode: str("postalCode"),
    city: str("city"),
    countryCode: str("countryCode") || "PL",
    phoneNumber: str("phoneNumber"),
    email: str("email"),
  };
}

function isAddressDraft(value: FieldValue | undefined): value is AddressDraft {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "street" in value
  );
}

export function isAddressDraftEmpty(draft: AddressDraft): boolean {
  return (
    !draft.name.trim() &&
    !draft.company.trim() &&
    !draft.street.trim() &&
    !draft.buildingNumber.trim() &&
    !draft.apartmentNumber.trim() &&
    !draft.postalCode.trim() &&
    !draft.city.trim() &&
    !draft.phoneNumber.trim() &&
    !draft.email.trim()
  );
}

function toAddressPayload(draft: AddressDraft): Address {
  const company = draft.company.trim();
  const apartment = draft.apartmentNumber.trim();
  const phone = draft.phoneNumber.trim();
  const email = draft.email.trim();
  return {
    name: draft.name.trim(),
    ...(company ? { company } : {}),
    street: draft.street.trim(),
    buildingNumber: draft.buildingNumber.trim(),
    ...(apartment ? { apartmentNumber: apartment } : {}),
    postalCode: draft.postalCode.trim(),
    city: draft.city.trim(),
    countryCode: (draft.countryCode.trim() || "PL").toUpperCase(),
    ...(phone ? { phoneNumber: phone } : {}),
    ...(email ? { email } : {}),
  };
}

export function isFieldVisibleForMode(
  field: ProviderField,
  authMode: ProviderAuthMode,
): boolean {
  if (!field.showInModes || field.showInModes.length === 0) {
    return true;
  }
  return field.showInModes.includes(authMode);
}

export function buildDefaultFieldValues(
  manifest: ProviderManifest | null,
  integration: Integration | null,
): Record<string, FieldValue> {
  const values: Record<string, FieldValue> = {};
  if (!manifest) {
    return values;
  }

  for (const field of manifest.fields) {
    if (field.target === "parentIntegrationId") {
      const existingParent =
        integration?.parentIntegrationId ??
        (typeof integration?.config["linkedMarketplaceIntegrationId"] ===
        "string"
          ? integration.config["linkedMarketplaceIntegrationId"]
          : "");
      values[field.key] = existingParent;
      continue;
    }

    if (field.target === "credentials") {
      values[field.key] =
        field.kind === "boolean"
          ? field.defaultValue === true
          : typeof field.defaultValue === "string"
            ? field.defaultValue
            : "";
      continue;
    }

    const existing = integration?.config[field.key];
    if (field.kind === "boolean") {
      values[field.key] =
        typeof existing === "boolean" ? existing : field.defaultValue === true;
    } else if (field.kind === "address") {
      values[field.key] = readAddressDraft(existing);
    } else if (field.kind === "string-list") {
      values[field.key] = Array.isArray(existing)
        ? existing.filter((item): item is string => typeof item === "string")
        : [];
    } else if (field.kind === "key-value") {
      values[field.key] = isPlainRecord(existing)
        ? JSON.stringify(existing, null, 2)
        : "";
    } else {
      values[field.key] =
        typeof existing === "string"
          ? existing
          : typeof field.defaultValue === "string"
            ? field.defaultValue
            : "";
    }
  }

  return values;
}

export function createInitialDeclarativeFormState(
  providers: readonly ProviderManifest[],
  integration: Integration | null,
): DeclarativeFormState {
  if (integration) {
    const manifest =
      providers.find(
        (p) => p.id.toUpperCase() === integration.provider.toUpperCase(),
      ) ?? null;
    const defaultAuthMode: ProviderAuthMode =
      manifest?.auth.modes.includes("oauth2") &&
      integration.config["authMode"] === "oauth"
        ? "oauth2"
        : ((manifest?.auth.modes.includes("manual")
            ? "manual"
            : manifest?.auth.modes[0]) ?? "manual");
    return {
      providerId: manifest ? manifest.id : CUSTOM_PROVIDER_ID,
      customProvider: manifest ? "" : integration.provider,
      type: integration.type,
      name: integration.name,
      status: integration.status,
      authMode: defaultAuthMode,
      fieldValues: buildDefaultFieldValues(manifest, integration),
      customCredentialsJson: "",
      customConfigJson: manifest
        ? ""
        : JSON.stringify(integration.config ?? {}, null, 2),
    };
  }

  const firstProvider = providers[0] ?? null;
  const authMode: ProviderAuthMode = firstProvider?.auth.modes[0] ?? "manual";
  return {
    providerId: firstProvider ? firstProvider.id : CUSTOM_PROVIDER_ID,
    customProvider: "",
    type: firstProvider?.type ?? IntegrationType.MARKETPLACE,
    name: "",
    status: IntegrationStatus.ACTIVE,
    authMode,
    fieldValues: buildDefaultFieldValues(firstProvider, null),
    customCredentialsJson: "{}",
    customConfigJson: "{}",
  };
}

export function isIntegrationsPermissionDenied(error: Error | null): boolean {
  return isApiProblemError(error) && error.status === 403;
}

export interface IntegrationFormValidationMessages {
  readonly requiredField: (fieldLabel: string) => string;
  readonly nameRequired: string;
  readonly providerRequired: string;
  readonly jsonObject: (fieldLabel: string) => string;
  readonly jsonInvalid: (fieldLabel: string) => string;
  readonly jsonEmptyObject: string;
  readonly addressRequired: (fieldLabel: string) => string;
  readonly invalidIban: string;
  readonly invalidUrl: string;
  readonly credentialsJsonLabel: string;
  readonly configJsonLabel: string;
}

const DEFAULT_VALIDATION_MESSAGES: IntegrationFormValidationMessages = {
  requiredField: (fieldLabel) => `${fieldLabel} is required.`,
  nameRequired: "Integration name is required.",
  providerRequired: "Provider identifier is required.",
  jsonObject: (fieldLabel) => `${fieldLabel} must be a JSON object.`,
  jsonInvalid: (fieldLabel) => `${fieldLabel} must be valid JSON.`,
  jsonEmptyObject: "Credentials JSON must contain at least one property.",
  addressRequired: (fieldLabel) =>
    `${fieldLabel}: name, street, building number, postal code, and city are required.`,
  invalidIban: "Invalid IBAN format or checksum.",
  invalidUrl: "Enter a valid HTTP or HTTPS URL.",
  credentialsJsonLabel: "Credentials JSON",
  configJsonLabel: "Config JSON",
};

function parseJsonObjectField(
  raw: string,
  fieldLabel: string,
  messages: IntegrationFormValidationMessages,
):
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: {} };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isPlainRecord(parsed)) {
      return { ok: false, error: messages.jsonObject(fieldLabel) };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, error: messages.jsonInvalid(fieldLabel) };
  }
}

export type BuildPayloadResult<T> =
  | { readonly ok: true; readonly payload: T }
  | {
      readonly ok: false;
      readonly fieldErrors: Readonly<Record<string, string>>;
    };

function collectManifestFields(params: {
  readonly state: DeclarativeFormState;
  readonly manifest: ProviderManifest;
  readonly isEditMode: boolean;
  readonly messages: IntegrationFormValidationMessages;
}): {
  readonly credentials: Record<string, unknown>;
  readonly config: Record<string, unknown>;
  readonly parentIntegrationId: string | null | undefined;
  readonly errors: Record<string, string>;
} {
  const { state, manifest, isEditMode, messages } = params;
  const credentials: Record<string, unknown> = {};
  const config: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  let parentIntegrationId: string | null | undefined;

  for (const field of manifest.fields) {
    if (!isFieldVisibleForMode(field, state.authMode)) {
      continue;
    }
    const rawValue = state.fieldValues[field.key];

    if (field.target === "parentIntegrationId") {
      const parentId = typeof rawValue === "string" ? rawValue.trim() : "";
      if (field.required && !parentId) {
        errors[field.key] = messages.requiredField(field.label);
      } else if (parentId) {
        parentIntegrationId = parentId;
      }
      continue;
    }

    if (field.kind === "boolean") {
      const target = field.target === "credentials" ? credentials : config;
      target[field.key] = rawValue === true;
      continue;
    }

    if (field.kind === "address") {
      if (isAddressDraft(rawValue) && !isAddressDraftEmpty(rawValue)) {
        if (
          !rawValue.name.trim() ||
          !rawValue.street.trim() ||
          !rawValue.buildingNumber.trim() ||
          !rawValue.postalCode.trim() ||
          !rawValue.city.trim()
        ) {
          errors[field.key] = messages.addressRequired(field.label);
        } else {
          config[field.key] = toAddressPayload(rawValue);
        }
      }
      continue;
    }

    if (field.kind === "string-list") {
      const list = Array.isArray(rawValue) ? rawValue : [];
      const cleaned = list
        .map((item) => String(item).trim())
        .filter((item) => item.length > 0);
      if (cleaned.length > 0) {
        config[field.key] = cleaned;
      }
      continue;
    }

    if (field.kind === "key-value") {
      const parsed = parseJsonObjectField(
        typeof rawValue === "string" ? rawValue : "",
        field.label,
        messages,
      );
      if (!parsed.ok) {
        errors[field.key] = parsed.error;
      } else if (Object.keys(parsed.value).length > 0) {
        config[field.key] = parsed.value;
      }
      continue;
    }

    const strValue = typeof rawValue === "string" ? rawValue.trim() : "";
    if (!strValue) {
      if (field.required && !(isEditMode && field.target === "credentials")) {
        errors[field.key] = messages.requiredField(field.label);
      }
      continue;
    }

    if (field.key === "codIban" && !isValidIbanSyntax(strValue)) {
      errors[field.key] = messages.invalidIban;
      continue;
    }

    if (field.key === "baseUrl") {
      try {
        const parsed = new URL(strValue);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          errors[field.key] = messages.invalidUrl;
          continue;
        }
      } catch {
        errors[field.key] = messages.invalidUrl;
        continue;
      }
    }

    const target = field.target === "credentials" ? credentials : config;
    target[field.key] = strValue;
  }

  if (manifest.inheritsParentCredentials && !isEditMode) {
    credentials["mode"] = "LINKED_MARKETPLACE";
    if (parentIntegrationId) {
      credentials["linkedMarketplaceIntegrationId"] = parentIntegrationId;
    }
  }

  return { credentials, config, parentIntegrationId, errors };
}

export function buildCreatePayloadFromManifest(
  state: DeclarativeFormState,
  manifest: ProviderManifest | null,
  messages: IntegrationFormValidationMessages = DEFAULT_VALIDATION_MESSAGES,
): BuildPayloadResult<CreateIntegrationRequest> {
  const errors: Record<string, string> = {};
  const trimmedName = state.name.trim();
  if (!trimmedName) {
    errors["name"] = messages.nameRequired;
  }

  if (!manifest) {
    const provider = state.customProvider.trim().toUpperCase();
    if (!provider) {
      errors["customProvider"] = messages.providerRequired;
    }
    const credsResult = parseJsonObjectField(
      state.customCredentialsJson,
      messages.credentialsJsonLabel,
      messages,
    );
    if (!credsResult.ok) {
      errors["customCredentialsJson"] = credsResult.error;
    } else if (Object.keys(credsResult.value).length === 0) {
      errors["customCredentialsJson"] = messages.jsonEmptyObject;
    }
    const configResult = parseJsonObjectField(
      state.customConfigJson,
      messages.configJsonLabel,
      messages,
    );
    if (!configResult.ok) {
      errors["customConfigJson"] = configResult.error;
    }
    if (Object.keys(errors).length > 0 || !credsResult.ok || !configResult.ok) {
      return { ok: false, fieldErrors: errors };
    }
    return {
      ok: true,
      payload: {
        name: trimmedName,
        type: state.type,
        provider,
        credentials: credsResult.value,
        config: configResult.value,
      },
    };
  }

  const collected = collectManifestFields({
    state,
    manifest,
    isEditMode: false,
    messages,
  });
  Object.assign(errors, collected.errors);

  if (Object.keys(errors).length > 0) {
    return { ok: false, fieldErrors: errors };
  }

  return {
    ok: true,
    payload: {
      name: trimmedName,
      type: manifest.type,
      provider: manifest.id,
      ...(collected.parentIntegrationId
        ? { parentIntegrationId: collected.parentIntegrationId }
        : {}),
      credentials: collected.credentials,
      config: collected.config,
    },
  };
}

export function buildUpdatePayloadFromManifest(
  state: DeclarativeFormState,
  manifest: ProviderManifest | null,
  messages: IntegrationFormValidationMessages = DEFAULT_VALIDATION_MESSAGES,
): BuildPayloadResult<UpdateIntegrationRequest> {
  const errors: Record<string, string> = {};
  const trimmedName = state.name.trim();
  if (!trimmedName) {
    errors["name"] = messages.nameRequired;
  }

  if (!manifest) {
    const credsResult = parseJsonObjectField(
      state.customCredentialsJson,
      messages.credentialsJsonLabel,
      messages,
    );
    if (!credsResult.ok) {
      errors["customCredentialsJson"] = credsResult.error;
    }
    const configResult = parseJsonObjectField(
      state.customConfigJson,
      messages.configJsonLabel,
      messages,
    );
    if (!configResult.ok) {
      errors["customConfigJson"] = configResult.error;
    }
    if (Object.keys(errors).length > 0 || !credsResult.ok || !configResult.ok) {
      return { ok: false, fieldErrors: errors };
    }
    return {
      ok: true,
      payload: {
        name: trimmedName,
        status: state.status,
        ...(Object.keys(credsResult.value).length > 0
          ? { credentials: credsResult.value }
          : {}),
        config: configResult.value,
      },
    };
  }

  const collected = collectManifestFields({
    state,
    manifest,
    isEditMode: true,
    messages,
  });
  Object.assign(errors, collected.errors);

  if (Object.keys(errors).length > 0) {
    return { ok: false, fieldErrors: errors };
  }

  return {
    ok: true,
    payload: {
      name: trimmedName,
      status: state.status,
      ...(collected.parentIntegrationId !== undefined
        ? { parentIntegrationId: collected.parentIntegrationId }
        : {}),
      ...(Object.keys(collected.credentials).length > 0
        ? { credentials: collected.credentials }
        : {}),
      config: collected.config,
    },
  };
}
