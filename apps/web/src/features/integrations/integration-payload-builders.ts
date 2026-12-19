import {
  isValidIbanSyntax,
  validateAllegroCredentials,
  validateInPostCredentials,
  type CreateIntegrationRequest,
  type Integration,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { isRecord } from "@/lib/api/errors";
import {
  defaultTypeForProviderMode,
  hasAnyCredentialInput,
  parseJsonObject,
  type IntegrationFieldErrors,
  type IntegrationFormValues,
} from "./integrations-state";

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
  if (values.providerMode === "ALLEGRO_WZA") {
    const linkedId = values.linkedMarketplaceIntegrationId.trim();
    if (linkedId.length === 0) {
      return {
        valid: false,
        errors: { linkedMarketplaceIntegrationId: "required" },
      };
    }
    return {
      valid: true,
      credentials: {
        mode: "LINKED_MARKETPLACE",
        linkedMarketplaceIntegrationId: linkedId,
      },
    };
  }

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

function buildOptionalAddressFromFields(fields: {
  readonly prefix: "sender" | "pickup";
  readonly name: string;
  readonly street: string;
  readonly buildingNumber: string;
  readonly postalCode: string;
  readonly city: string;
  readonly countryCode: string;
  readonly phoneNumber: string;
  readonly email: string;
}):
  | {
      readonly valid: true;
      readonly address?: Record<string, unknown>;
    }
  | {
      readonly valid: false;
      readonly errors: IntegrationFieldErrors;
    } {
  const name = fields.name.trim();
  const street = fields.street.trim();
  const buildingNumber = fields.buildingNumber.trim();
  const postalCode = fields.postalCode.trim();
  const city = fields.city.trim();
  const countryCode = fields.countryCode.trim().toUpperCase();
  const phoneNumber = fields.phoneNumber.trim();
  const email = fields.email.trim();

  const hasAny =
    name.length > 0 ||
    street.length > 0 ||
    buildingNumber.length > 0 ||
    postalCode.length > 0 ||
    city.length > 0 ||
    phoneNumber.length > 0 ||
    email.length > 0;

  if (!hasAny) {
    return { valid: true };
  }

  const errors: IntegrationFieldErrors = {};
  if (name.length === 0) {
    errors[fields.prefix === "sender" ? "senderName" : "pickupName"] =
      "required";
  }
  if (street.length === 0) {
    errors[fields.prefix === "sender" ? "senderStreet" : "pickupStreet"] =
      "required";
  }
  if (buildingNumber.length === 0) {
    errors[
      fields.prefix === "sender"
        ? "senderBuildingNumber"
        : "pickupBuildingNumber"
    ] = "required";
  }
  if (postalCode.length === 0) {
    errors[
      fields.prefix === "sender" ? "senderPostalCode" : "pickupPostalCode"
    ] = "required";
  }
  if (city.length === 0) {
    errors[fields.prefix === "sender" ? "senderCity" : "pickupCity"] =
      "required";
  }
  if (countryCode.length !== 2) {
    errors[
      fields.prefix === "sender" ? "senderCountryCode" : "pickupCountryCode"
    ] = "required";
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    address: {
      name,
      street,
      buildingNumber,
      postalCode,
      city,
      countryCode,
      ...(phoneNumber.length > 0 ? { phoneNumber } : {}),
      ...(email.length > 0 ? { email } : {}),
    },
  };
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
    const senderResult = buildOptionalAddressFromFields({
      prefix: "sender",
      name: values.senderName,
      street: values.senderStreet,
      buildingNumber: values.senderBuildingNumber,
      postalCode: values.senderPostalCode,
      city: values.senderCity,
      countryCode: values.senderCountryCode,
      phoneNumber: values.senderPhoneNumber,
      email: values.senderEmail,
    });
    if (!senderResult.valid) {
      return { valid: false, errors: senderResult.errors };
    }
    if (senderResult.address) {
      return {
        valid: true,
        config: {
          ...baseConfig,
          sandbox: values.sandbox,
          senderAddress: senderResult.address,
        },
      };
    }
  }

  if (values.providerMode === "ALLEGRO_WZA") {
    let errors: IntegrationFieldErrors = {};
    const linkedId = values.linkedMarketplaceIntegrationId.trim();
    if (linkedId.length === 0) {
      errors = { ...errors, linkedMarketplaceIntegrationId: "required" };
    }

    const senderResult = buildOptionalAddressFromFields({
      prefix: "sender",
      name: values.senderName,
      street: values.senderStreet,
      buildingNumber: values.senderBuildingNumber,
      postalCode: values.senderPostalCode,
      city: values.senderCity,
      countryCode: values.senderCountryCode,
      phoneNumber: values.senderPhoneNumber,
      email: values.senderEmail,
    });
    if (!senderResult.valid) {
      errors = { ...errors, ...senderResult.errors };
    }

    const pickupResult = values.useSamePickupAddress
      ? { valid: true as const, address: undefined }
      : buildOptionalAddressFromFields({
          prefix: "pickup",
          name: values.pickupName,
          street: values.pickupStreet,
          buildingNumber: values.pickupBuildingNumber,
          postalCode: values.pickupPostalCode,
          city: values.pickupCity,
          countryCode: values.pickupCountryCode,
          phoneNumber: values.pickupPhoneNumber,
          email: values.pickupEmail,
        });
    if (!pickupResult.valid) {
      errors = { ...errors, ...pickupResult.errors };
    }

    const codIban = values.codIban.replace(/\s+/g, "").toUpperCase();
    if (codIban.length > 0 && !isValidIbanSyntax(codIban)) {
      errors = { ...errors, codIban: "invalidIban" };
    }

    let parsedAdditionalProperties: Record<string, string> | undefined;
    const rawPropsText = values.defaultAdditionalPropertiesJson.trim();
    if (rawPropsText.length > 0) {
      const parsedProps = parseJsonObject(rawPropsText, false);
      if (!parsedProps.ok) {
        errors = {
          ...errors,
          defaultAdditionalPropertiesJson: parsedProps.code,
        };
      } else {
        const stringMap: Record<string, string> = {};
        let hasNonString = false;
        for (const [k, v] of Object.entries(parsedProps.value)) {
          if (typeof v !== "string") {
            hasNonString = true;
            break;
          }
          stringMap[k] = v;
        }
        if (hasNonString) {
          errors = {
            ...errors,
            defaultAdditionalPropertiesJson: "jsonValuesMustBeStrings",
          };
        } else if (Object.keys(stringMap).length > 0) {
          parsedAdditionalProperties = stringMap;
        }
      }
    }

    if (Object.keys(errors).length > 0) {
      return { valid: false, errors };
    }

    const parsedServices = values.defaultAdditionalServicesText
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const codOwnerName = values.codOwnerName.trim();
    const wzaCredentialsId = values.wzaCredentialsId.trim();
    const textOnLabelTemplate = values.textOnLabelTemplate.trim();

    const nextConfig: Record<string, unknown> = {
      ...baseConfig,
      sandbox: values.sandbox,
      linkedMarketplaceIntegrationId: linkedId,
    };

    if (senderResult.valid && senderResult.address) {
      nextConfig["senderAddress"] = senderResult.address;
    } else {
      delete nextConfig["senderAddress"];
    }

    if (pickupResult.valid && pickupResult.address) {
      nextConfig["defaultPickupAddress"] = pickupResult.address;
    } else {
      delete nextConfig["defaultPickupAddress"];
    }

    if (codIban.length > 0) {
      nextConfig["codIban"] = codIban;
    } else {
      delete nextConfig["codIban"];
    }

    if (codOwnerName.length > 0) {
      nextConfig["codOwnerName"] = codOwnerName;
    } else {
      delete nextConfig["codOwnerName"];
    }

    if (wzaCredentialsId.length > 0) {
      nextConfig["wzaCredentialsId"] = wzaCredentialsId;
    } else {
      delete nextConfig["wzaCredentialsId"];
    }

    if (textOnLabelTemplate.length > 0) {
      nextConfig["textOnLabelTemplate"] = textOnLabelTemplate;
    } else {
      delete nextConfig["textOnLabelTemplate"];
    }

    if (parsedServices.length > 0) {
      nextConfig["defaultAdditionalServices"] = Array.from(
        new Set(parsedServices),
      );
    } else {
      delete nextConfig["defaultAdditionalServices"];
    }

    if (parsedAdditionalProperties) {
      nextConfig["defaultAdditionalProperties"] = parsedAdditionalProperties;
    } else {
      delete nextConfig["defaultAdditionalProperties"];
    }

    return { valid: true, config: nextConfig };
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

  const parentIntegrationId =
    values.providerMode === "ALLEGRO_WZA"
      ? values.linkedMarketplaceIntegrationId.trim()
      : undefined;

  return {
    valid: true,
    payload: {
      name: trimmedName,
      type: resolvedType,
      provider,
      ...(parentIntegrationId ? { parentIntegrationId } : {}),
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

  const parentIntegrationId =
    values.providerMode === "ALLEGRO_WZA"
      ? values.linkedMarketplaceIntegrationId.trim()
      : undefined;

  return {
    valid: true,
    payload: {
      name: trimmedName,
      status: values.status,
      ...(parentIntegrationId ? { parentIntegrationId } : {}),
      config: configResult.config,
      ...(rotatedCredentials !== undefined
        ? { credentials: rotatedCredentials }
        : {}),
    },
  };
}
