"use client";

import {
  IntegrationType,
  type Integration,
  type ProviderField,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { PasswordInput } from "@/components/openbase/password-input";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  createEmptyAddressDraft,
  type AddressDraft,
  type FieldValue,
} from "./declarative-form-state";

type IntegrationFieldMessageKey =
  | "fields.sandbox.label"
  | "fields.sandbox.description"
  | "fields.allegroSandbox.label"
  | "fields.allegroSandbox.description"
  | "fields.inpostSandbox.label"
  | "fields.inpostSandbox.description"
  | "fields.erliApiKey.label"
  | "fields.erliApiKey.description"
  | "fields.erliSandbox.label"
  | "fields.erliSandbox.description"
  | "fields.erliOverrideFrozenStock.label"
  | "fields.erliOverrideFrozenStock.description"
  | "fields.erliDefaultPostingPointId.label"
  | "fields.erliDefaultPostingPointId.description"
  | "fields.erliAdditionalInformationTemplate.label"
  | "fields.erliAdditionalInformationTemplate.description"
  | "fields.clientId.label"
  | "fields.clientId.description"
  | "fields.clientSecret.label"
  | "fields.clientSecret.description"
  | "fields.accessToken.label"
  | "fields.refreshToken.label"
  | "fields.webhookSecret.label"
  | "fields.baseUrl.label"
  | "fields.token.label"
  | "fields.organizationId.label"
  | "fields.parentIntegrationId.label"
  | "fields.senderAddress.label"
  | "fields.defaultPickupAddress.label"
  | "fields.codIban.label"
  | "fields.codOwnerName.label"
  | "fields.wzaCredentialsId.label"
  | "fields.textOnLabelTemplate.label";

const KNOWN_FIELD_MESSAGE_KEYS: Readonly<
  Record<string, IntegrationFieldMessageKey>
> = {
  "fields.sandbox.label": "fields.sandbox.label",
  "fields.sandbox.description": "fields.sandbox.description",
  "fields.allegroSandbox.label": "fields.allegroSandbox.label",
  "fields.allegroSandbox.description": "fields.allegroSandbox.description",
  "fields.inpostSandbox.label": "fields.inpostSandbox.label",
  "fields.inpostSandbox.description": "fields.inpostSandbox.description",
  "fields.erliApiKey.label": "fields.erliApiKey.label",
  "fields.erliApiKey.description": "fields.erliApiKey.description",
  "fields.erliSandbox.label": "fields.erliSandbox.label",
  "fields.erliSandbox.description": "fields.erliSandbox.description",
  "fields.erliOverrideFrozenStock.label":
    "fields.erliOverrideFrozenStock.label",
  "fields.erliOverrideFrozenStock.description":
    "fields.erliOverrideFrozenStock.description",
  "fields.erliDefaultPostingPointId.label":
    "fields.erliDefaultPostingPointId.label",
  "fields.erliDefaultPostingPointId.description":
    "fields.erliDefaultPostingPointId.description",
  "fields.erliAdditionalInformationTemplate.label":
    "fields.erliAdditionalInformationTemplate.label",
  "fields.erliAdditionalInformationTemplate.description":
    "fields.erliAdditionalInformationTemplate.description",
  "fields.clientId.label": "fields.clientId.label",
  "fields.clientId.description": "fields.clientId.description",
  "fields.clientSecret.label": "fields.clientSecret.label",
  "fields.clientSecret.description": "fields.clientSecret.description",
  "fields.accessToken.label": "fields.accessToken.label",
  "fields.refreshToken.label": "fields.refreshToken.label",
  "fields.webhookSecret.label": "fields.webhookSecret.label",
  "fields.baseUrl.label": "fields.baseUrl.label",
  "fields.token.label": "fields.token.label",
  "fields.organizationId.label": "fields.organizationId.label",
  "fields.parentIntegrationId.label": "fields.parentIntegrationId.label",
  "fields.senderAddress.label": "fields.senderAddress.label",
  "fields.defaultPickupAddress.label": "fields.defaultPickupAddress.label",
  "fields.codIban.label": "fields.codIban.label",
  "fields.codOwnerName.label": "fields.codOwnerName.label",
  "fields.wzaCredentialsId.label": "fields.wzaCredentialsId.label",
  "fields.textOnLabelTemplate.label": "fields.textOnLabelTemplate.label",
};

export interface DeclarativeFieldRendererProps {
  readonly field: ProviderField;
  readonly value: FieldValue | undefined;
  readonly error?: string;
  readonly isEditMode: boolean;
  readonly availableIntegrations: readonly Integration[];
  readonly onChange: (key: string, nextValue: FieldValue) => void;
}

function asAddressDraft(value: FieldValue | undefined): AddressDraft {
  if (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "street" in value
  ) {
    return value;
  }
  return createEmptyAddressDraft();
}

const ADDRESS_INPUTS: readonly {
  readonly key: keyof AddressDraft;
  readonly labelKey:
    | "addressFields.name"
    | "addressFields.company"
    | "addressFields.street"
    | "addressFields.buildingNumber"
    | "addressFields.apartmentNumber"
    | "addressFields.postalCode"
    | "addressFields.city"
    | "addressFields.countryCode"
    | "addressFields.phoneNumber"
    | "addressFields.email";
  readonly placeholder?: string;
}[] = [
  { key: "name", labelKey: "addressFields.name" },
  { key: "company", labelKey: "addressFields.company" },
  { key: "street", labelKey: "addressFields.street" },
  { key: "buildingNumber", labelKey: "addressFields.buildingNumber" },
  { key: "apartmentNumber", labelKey: "addressFields.apartmentNumber" },
  {
    key: "postalCode",
    labelKey: "addressFields.postalCode",
    placeholder: "00-001",
  },
  { key: "city", labelKey: "addressFields.city" },
  {
    key: "countryCode",
    labelKey: "addressFields.countryCode",
    placeholder: "PL",
  },
  { key: "phoneNumber", labelKey: "addressFields.phoneNumber" },
  { key: "email", labelKey: "addressFields.email" },
];

export function DeclarativeFieldRenderer({
  field,
  value,
  error,
  isEditMode,
  availableIntegrations,
  onChange,
}: DeclarativeFieldRendererProps) {
  const t = useTranslations("integrations");
  const inputId = `provider-field-${field.key}`;
  const errorId = `${inputId}-error`;
  const isRequired =
    Boolean(field.required) && !(isEditMode && field.target === "credentials");

  const resolvedLabelKey = field.labelKey
    ? KNOWN_FIELD_MESSAGE_KEYS[field.labelKey]
    : undefined;
  const fieldLabel = resolvedLabelKey ? t(resolvedLabelKey) : field.label;

  const resolvedDescriptionKey = field.descriptionKey
    ? KNOWN_FIELD_MESSAGE_KEYS[field.descriptionKey]
    : undefined;
  const fieldDescription = resolvedDescriptionKey
    ? t(resolvedDescriptionKey)
    : field.description;

  if (field.kind === "boolean") {
    return (
      <div className="space-y-1">
        <label
          htmlFor={inputId}
          className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground"
        >
          <Checkbox
            id={inputId}
            checked={value === true}
            onCheckedChange={(checked) => onChange(field.key, checked === true)}
          />
          <span>{fieldLabel}</span>
        </label>
        {fieldDescription ? (
          <p className="pl-6 text-xs text-muted-foreground">
            {fieldDescription}
          </p>
        ) : null}
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  if (field.kind === "address") {
    const draft = asAddressDraft(value);
    return (
      <fieldset className="space-y-2 rounded-lg border p-3">
        <legend className="px-1 text-xs font-medium text-foreground">
          {fieldLabel}
        </legend>
        <div className="grid grid-cols-12 gap-2.5">
          {ADDRESS_INPUTS.map((addrField) => {
            const addrInputId = `${inputId}-${addrField.key}`;
            const colSpan =
              addrField.key === "street"
                ? "col-span-12 sm:col-span-6"
                : addrField.key === "buildingNumber" ||
                    addrField.key === "apartmentNumber"
                  ? "col-span-6 sm:col-span-3"
                  : addrField.key === "postalCode"
                    ? "col-span-5 sm:col-span-4"
                    : addrField.key === "city"
                      ? "col-span-7 sm:col-span-5"
                      : addrField.key === "countryCode"
                        ? "col-span-12 sm:col-span-3"
                        : "col-span-12 sm:col-span-6";
            return (
              <div key={addrField.key} className={`space-y-1 ${colSpan}`}>
                <label
                  htmlFor={addrInputId}
                  className="text-xs text-muted-foreground"
                >
                  {t(addrField.labelKey)}
                </label>
                <Input
                  id={addrInputId}
                  value={draft[addrField.key]}
                  placeholder={addrField.placeholder}
                  onChange={(e) =>
                    onChange(field.key, {
                      ...draft,
                      [addrField.key]: e.target.value,
                    })
                  }
                />
              </div>
            );
          })}
        </div>
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </fieldset>
    );
  }

  if (field.kind === "parent-integration") {
    const parentProvider = field.parentProvider?.trim().toUpperCase();
    const candidates = availableIntegrations.filter(
      (item) =>
        item.type === IntegrationType.MARKETPLACE &&
        (!parentProvider || item.provider.toUpperCase() === parentProvider),
    );
    const stringVal = typeof value === "string" ? value : "";
    return (
      <div className="space-y-1.5">
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-foreground"
        >
          {fieldLabel}
          {isRequired ? " *" : ""}
        </label>
        <Select
          value={stringVal || undefined}
          onValueChange={(nextVal) => {
            if (nextVal !== null) {
              onChange(field.key, nextVal);
            }
          }}
        >
          <SelectTrigger
            id={inputId}
            aria-invalid={Boolean(error)}
            className="w-full"
          >
            <SelectValue placeholder={t("form.selectMarketplacePlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {candidates.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {candidate.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {candidates.length === 0 ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t("form.noParentIntegration", {
              provider: parentProvider ?? "marketplace",
            })}
          </p>
        ) : null}
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  if (field.kind === "select") {
    const stringVal = typeof value === "string" ? value : "";
    return (
      <div className="space-y-1.5">
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-foreground"
        >
          {fieldLabel}
          {isRequired ? " *" : ""}
        </label>
        <Select
          value={stringVal || undefined}
          onValueChange={(nextVal) => {
            if (nextVal !== null) {
              onChange(field.key, nextVal);
            }
          }}
        >
          <SelectTrigger
            id={inputId}
            aria-invalid={Boolean(error)}
            className="w-full"
          >
            <SelectValue
              placeholder={field.placeholder ?? t("form.selectPlaceholder")}
            />
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  if (field.kind === "string-list") {
    const listText = Array.isArray(value) ? value.join("\n") : "";
    return (
      <div className="space-y-1.5">
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-foreground"
        >
          {fieldLabel}
        </label>
        <Textarea
          id={inputId}
          value={listText}
          placeholder={field.placeholder ?? t("form.stringListPlaceholder")}
          rows={3}
          onChange={(e) =>
            onChange(
              field.key,
              e.target.value
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean),
            )
          }
        />
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  if (field.kind === "key-value") {
    const stringVal = typeof value === "string" ? value : "";
    return (
      <div className="space-y-1.5">
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-foreground"
        >
          {fieldLabel}
        </label>
        <Textarea
          id={inputId}
          value={stringVal}
          placeholder={field.placeholder ?? '{"key": "value"}'}
          rows={3}
          className="font-mono text-xs"
          onChange={(e) => onChange(field.key, e.target.value)}
        />
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const stringVal = typeof value === "string" ? value : "";
  const isPassword = field.kind === "password" || field.secret === true;
  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="text-xs font-medium text-foreground">
        {fieldLabel}
        {isRequired ? " *" : ""}
      </label>
      {isPassword ? (
        <PasswordInput
          id={inputId}
          value={stringVal}
          placeholder={
            isEditMode ? t("form.passwordKeepPlaceholder") : field.placeholder
          }
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => onChange(field.key, e.target.value)}
        />
      ) : (
        <Input
          id={inputId}
          type="text"
          value={stringVal}
          placeholder={field.placeholder}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => onChange(field.key, e.target.value)}
        />
      )}
      {fieldDescription ? (
        <p className="text-xs text-muted-foreground">{fieldDescription}</p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
