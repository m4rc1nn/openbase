import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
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
  | "organizationId"
  | "apiToken"
  | "webhookSecret"
  | "customCredentialsJson"
  | "customConfigJson";

export type IntegrationValidationCode =
  | "required"
  | "providerRequired"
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
  readonly organizationId: string;
  readonly apiToken: string;
  readonly webhookSecret: string;
  readonly customCredentialsJson: string;
  readonly sandbox: boolean;
  readonly customConfigJson: string;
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
      organizationId: "",
      apiToken: "",
      webhookSecret: "",
      customCredentialsJson: '{\n  "apiKey": ""\n}',
      sandbox: false,
      customConfigJson: "{}",
    };
  }

  const providerMode = resolveProviderMode(integration.provider);
  const sandboxValue =
    isRecord(integration.config) && integration.config["sandbox"] === true;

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
    organizationId: "",
    apiToken: "",
    webhookSecret: "",
    customCredentialsJson: "",
    sandbox: sandboxValue,
    customConfigJson,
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
    values.clientId.trim().length > 0 ||
    values.clientSecret.trim().length > 0 ||
    values.organizationId.trim().length > 0 ||
    values.apiToken.trim().length > 0 ||
    values.webhookSecret.trim().length > 0 ||
    values.customCredentialsJson.trim().length > 0
  );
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
  const errors: IntegrationFieldErrors = {};

  if (values.providerMode === "ALLEGRO") {
    const clientId = values.clientId.trim();
    const clientSecret = values.clientSecret.trim();
    const webhookSecret = values.webhookSecret.trim();

    if (clientId.length === 0) {
      errors.clientId = "required";
    }
    if (clientSecret.length === 0) {
      errors.clientSecret = "required";
    }
    if (Object.keys(errors).length > 0) {
      return { valid: false, errors };
    }

    return {
      valid: true,
      credentials: {
        clientId,
        clientSecret,
        ...(webhookSecret.length > 0 ? { webhookSecret } : {}),
      },
    };
  }

  if (values.providerMode === "INPOST") {
    const organizationId = values.organizationId.trim();
    const apiToken = values.apiToken.trim();
    const webhookSecret = values.webhookSecret.trim();

    if (organizationId.length === 0) {
      errors.organizationId = "required";
    }
    if (apiToken.length === 0) {
      errors.apiToken = "required";
    }
    if (Object.keys(errors).length > 0) {
      return { valid: false, errors };
    }

    return {
      valid: true,
      credentials: {
        organizationId,
        token: apiToken,
        ...(webhookSecret.length > 0 ? { webhookSecret } : {}),
      },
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

  return {
    valid: true,
    payload: {
      name: trimmedName,
      type: values.type,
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
