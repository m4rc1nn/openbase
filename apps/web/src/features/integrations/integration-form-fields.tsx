"use client";

import type { ReactNode } from "react";
import { LockKeyhole, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  CredentialFieldKey,
  IntegrationFieldErrors,
  IntegrationFormValues,
  IntegrationValidationCode,
} from "./integrations-state";

export type ResolveIntegrationErrorText = (
  code: IntegrationValidationCode | undefined,
) => string | undefined;

export interface IntegrationFormFieldProps {
  readonly htmlFor: string;
  readonly label: string;
  readonly errorId?: string;
  readonly errorText?: string;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * Renders a labeled integration form control with consistent inline error placement.
 */
export function IntegrationFormField({
  htmlFor,
  label,
  errorId,
  errorText,
  className,
  children,
}: IntegrationFormFieldProps) {
  return (
    <div className={className}>
      <label
        htmlFor={htmlFor}
        className="mb-1 block text-xs font-medium text-foreground"
      >
        {label}
      </label>
      {children}
      {errorText ? (
        <p id={errorId} className="mt-1 text-xs text-destructive">
          {errorText}
        </p>
      ) : null}
    </div>
  );
}

export interface InPostSenderFieldsetProps {
  readonly values: IntegrationFormValues;
  readonly fieldErrors: IntegrationFieldErrors;
  readonly onChangeField: <K extends keyof IntegrationFormValues>(
    field: K,
    value: IntegrationFormValues[K],
  ) => void;
  readonly onBlurField: (field: CredentialFieldKey) => void;
  readonly resolveErrorText: ResolveIntegrationErrorText;
}

/**
 * Renders the InPost shipper/return sender address fieldset.
 */
export function InPostSenderFieldset({
  values,
  fieldErrors,
  onChangeField,
  onBlurField,
  resolveErrorText,
}: InPostSenderFieldsetProps) {
  const t = useTranslations("integrations");

  return (
    <fieldset className="space-y-2.5 rounded-lg border p-3">
      <legend className="px-1 text-xs font-semibold text-foreground">
        {t("form.senderAddress.title")}
      </legend>
      <p className="text-xs text-muted-foreground">
        {t("form.senderAddress.description")}
      </p>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <IntegrationFormField
          htmlFor="integration-sender-name"
          label={t("form.senderAddress.name")}
          errorId="integration-sender-name-error"
          errorText={resolveErrorText(fieldErrors.senderName)}
          className="sm:col-span-2"
        >
          <Input
            id="integration-sender-name"
            name="senderName"
            autoComplete="organization"
            value={values.senderName}
            onChange={(event) =>
              onChangeField("senderName", event.target.value)
            }
            onBlur={() => onBlurField("senderName")}
            aria-invalid={Boolean(fieldErrors.senderName)}
            aria-describedby={
              fieldErrors.senderName
                ? "integration-sender-name-error"
                : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor="integration-sender-street"
          label={t("form.senderAddress.street")}
          errorId="integration-sender-street-error"
          errorText={resolveErrorText(fieldErrors.senderStreet)}
        >
          <Input
            id="integration-sender-street"
            name="senderStreet"
            autoComplete="address-line1"
            value={values.senderStreet}
            onChange={(event) =>
              onChangeField("senderStreet", event.target.value)
            }
            onBlur={() => onBlurField("senderStreet")}
            aria-invalid={Boolean(fieldErrors.senderStreet)}
            aria-describedby={
              fieldErrors.senderStreet
                ? "integration-sender-street-error"
                : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor="integration-sender-building"
          label={t("form.senderAddress.buildingNumber")}
          errorId="integration-sender-building-error"
          errorText={resolveErrorText(fieldErrors.senderBuildingNumber)}
        >
          <Input
            id="integration-sender-building"
            name="senderBuildingNumber"
            autoComplete="address-line2"
            value={values.senderBuildingNumber}
            onChange={(event) =>
              onChangeField("senderBuildingNumber", event.target.value)
            }
            onBlur={() => onBlurField("senderBuildingNumber")}
            aria-invalid={Boolean(fieldErrors.senderBuildingNumber)}
            aria-describedby={
              fieldErrors.senderBuildingNumber
                ? "integration-sender-building-error"
                : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor="integration-sender-postal"
          label={t("form.senderAddress.postalCode")}
          errorId="integration-sender-postal-error"
          errorText={resolveErrorText(fieldErrors.senderPostalCode)}
        >
          <Input
            id="integration-sender-postal"
            name="senderPostalCode"
            autoComplete="postal-code"
            spellCheck={false}
            value={values.senderPostalCode}
            onChange={(event) =>
              onChangeField("senderPostalCode", event.target.value)
            }
            onBlur={() => onBlurField("senderPostalCode")}
            aria-invalid={Boolean(fieldErrors.senderPostalCode)}
            aria-describedby={
              fieldErrors.senderPostalCode
                ? "integration-sender-postal-error"
                : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor="integration-sender-city"
          label={t("form.senderAddress.city")}
          errorId="integration-sender-city-error"
          errorText={resolveErrorText(fieldErrors.senderCity)}
        >
          <Input
            id="integration-sender-city"
            name="senderCity"
            autoComplete="address-level2"
            value={values.senderCity}
            onChange={(event) =>
              onChangeField("senderCity", event.target.value)
            }
            onBlur={() => onBlurField("senderCity")}
            aria-invalid={Boolean(fieldErrors.senderCity)}
            aria-describedby={
              fieldErrors.senderCity
                ? "integration-sender-city-error"
                : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor="integration-sender-country"
          label={t("form.senderAddress.countryCode")}
          errorId="integration-sender-country-error"
          errorText={resolveErrorText(fieldErrors.senderCountryCode)}
        >
          <Input
            id="integration-sender-country"
            name="senderCountryCode"
            autoComplete="country"
            spellCheck={false}
            value={values.senderCountryCode}
            maxLength={2}
            onChange={(event) =>
              onChangeField(
                "senderCountryCode",
                event.target.value.toUpperCase(),
              )
            }
            onBlur={() => onBlurField("senderCountryCode")}
            aria-invalid={Boolean(fieldErrors.senderCountryCode)}
            aria-describedby={
              fieldErrors.senderCountryCode
                ? "integration-sender-country-error"
                : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor="integration-sender-phone"
          label={t("form.senderAddress.phoneNumber")}
        >
          <Input
            id="integration-sender-phone"
            name="senderPhoneNumber"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={values.senderPhoneNumber}
            onChange={(event) =>
              onChangeField("senderPhoneNumber", event.target.value)
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor="integration-sender-email"
          label={t("form.senderAddress.email")}
          className="sm:col-span-2"
        >
          <Input
            id="integration-sender-email"
            name="senderEmail"
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={values.senderEmail}
            onChange={(event) =>
              onChangeField("senderEmail", event.target.value)
            }
          />
        </IntegrationFormField>
      </div>
    </fieldset>
  );
}

export interface IntegrationCredentialsFieldsetProps {
  readonly isEditMode: boolean;
  readonly values: IntegrationFormValues;
  readonly fieldErrors: IntegrationFieldErrors;
  readonly onToggleRotate: (checked: boolean) => void;
  readonly onChangeField: <K extends keyof IntegrationFormValues>(
    field: K,
    value: IntegrationFormValues[K],
  ) => void;
  readonly onBlurField: (field: CredentialFieldKey) => void;
  readonly resolveErrorText: ResolveIntegrationErrorText;
}

/**
 * Renders provider credential inputs and edit-mode credential rotation controls.
 */
export function IntegrationCredentialsFieldset({
  isEditMode,
  values,
  fieldErrors,
  onToggleRotate,
  onChangeField,
  onBlurField,
  resolveErrorText,
}: IntegrationCredentialsFieldsetProps) {
  const t = useTranslations("integrations");
  const showCredentialInputs = !isEditMode || values.rotateCredentials;

  return (
    <fieldset className="space-y-3">
      <legend className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        {isEditMode ? (
          <RefreshCw aria-hidden="true" className="size-3.5" />
        ) : (
          <LockKeyhole aria-hidden="true" className="size-3.5" />
        )}
        <span>
          {isEditMode
            ? t("form.credentialRotationTitle")
            : t("form.credentialsTitle")}
        </span>
      </legend>

      <p className="text-xs text-muted-foreground">
        {isEditMode
          ? t("form.credentialEditNotice")
          : t("form.credentialCreateNotice")}
      </p>

      {isEditMode ? (
        <label
          htmlFor="integration-rotate-credentials"
          className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed p-2.5 text-xs font-medium text-foreground select-none"
        >
          <Checkbox
            id="integration-rotate-credentials"
            checked={values.rotateCredentials}
            onCheckedChange={(checked) => onToggleRotate(Boolean(checked))}
          />
          <span>{t("form.rotateCredentialsCheckbox")}</span>
        </label>
      ) : null}

      {showCredentialInputs ? (
        <div className="space-y-3">
          {values.providerMode === "ALLEGRO" ? (
            <>
              <IntegrationFormField
                htmlFor="integration-access-token"
                label={t("form.allegro.accessToken")}
                errorId="integration-access-token-error"
                errorText={resolveErrorText(fieldErrors.accessToken)}
              >
                <Input
                  id="integration-access-token"
                  name="accessToken"
                  type="password"
                  value={values.accessToken}
                  onChange={(event) =>
                    onChangeField("accessToken", event.target.value)
                  }
                  onBlur={() => onBlurField("accessToken")}
                  autoComplete="new-password"
                  spellCheck={false}
                  aria-invalid={Boolean(fieldErrors.accessToken)}
                  aria-describedby={
                    fieldErrors.accessToken
                      ? "integration-access-token-error"
                      : undefined
                  }
                  required
                />
              </IntegrationFormField>

              <IntegrationFormField
                htmlFor="integration-refresh-token"
                label={t("form.allegro.refreshToken")}
              >
                <Input
                  id="integration-refresh-token"
                  name="refreshToken"
                  type="password"
                  value={values.refreshToken}
                  onChange={(event) =>
                    onChangeField("refreshToken", event.target.value)
                  }
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder={t("form.allegro.refreshTokenPlaceholder")}
                />
              </IntegrationFormField>
            </>
          ) : null}

          {values.providerMode === "INPOST" ? (
            <>
              <IntegrationFormField
                htmlFor="integration-organization-id"
                label={t("form.inpost.organizationId")}
                errorId="integration-organization-id-error"
                errorText={resolveErrorText(fieldErrors.organizationId)}
              >
                <Input
                  id="integration-organization-id"
                  name="organizationId"
                  value={values.organizationId}
                  onChange={(event) =>
                    onChangeField("organizationId", event.target.value)
                  }
                  onBlur={() => onBlurField("organizationId")}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={Boolean(fieldErrors.organizationId)}
                  aria-describedby={
                    fieldErrors.organizationId
                      ? "integration-organization-id-error"
                      : undefined
                  }
                  required
                />
              </IntegrationFormField>

              <IntegrationFormField
                htmlFor="integration-api-token"
                label={t("form.inpost.apiToken")}
                errorId="integration-api-token-error"
                errorText={resolveErrorText(fieldErrors.apiToken)}
              >
                <Input
                  id="integration-api-token"
                  name="apiToken"
                  type="password"
                  value={values.apiToken}
                  onChange={(event) =>
                    onChangeField("apiToken", event.target.value)
                  }
                  onBlur={() => onBlurField("apiToken")}
                  autoComplete="new-password"
                  spellCheck={false}
                  aria-invalid={Boolean(fieldErrors.apiToken)}
                  aria-describedby={
                    fieldErrors.apiToken
                      ? "integration-api-token-error"
                      : undefined
                  }
                  required
                />
              </IntegrationFormField>
            </>
          ) : null}

          {values.providerMode === "ALLEGRO" ||
          values.providerMode === "INPOST" ? (
            <>
              <IntegrationFormField
                htmlFor="integration-base-url"
                label={t("form.baseUrlLabel")}
                errorId="integration-base-url-error"
                errorText={resolveErrorText(fieldErrors.baseUrl)}
              >
                <Input
                  id="integration-base-url"
                  name="baseUrl"
                  type="url"
                  value={values.baseUrl}
                  onChange={(event) =>
                    onChangeField("baseUrl", event.target.value)
                  }
                  onBlur={() => onBlurField("baseUrl")}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={t("form.baseUrlPlaceholder")}
                  aria-invalid={Boolean(fieldErrors.baseUrl)}
                  aria-describedby={
                    fieldErrors.baseUrl
                      ? "integration-base-url-error"
                      : undefined
                  }
                />
              </IntegrationFormField>

              <IntegrationFormField
                htmlFor="integration-webhook-secret"
                label={t("form.webhookSecretLabel")}
                errorId="integration-webhook-secret-error"
                errorText={resolveErrorText(fieldErrors.webhookSecret)}
              >
                <Input
                  id="integration-webhook-secret"
                  name="webhookSecret"
                  type="password"
                  value={values.webhookSecret}
                  onChange={(event) =>
                    onChangeField("webhookSecret", event.target.value)
                  }
                  onBlur={() => onBlurField("webhookSecret")}
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder={t("form.webhookSecretPlaceholder")}
                  aria-invalid={Boolean(fieldErrors.webhookSecret)}
                  aria-describedby={
                    fieldErrors.webhookSecret
                      ? "integration-webhook-secret-error"
                      : undefined
                  }
                />
              </IntegrationFormField>
            </>
          ) : (
            <IntegrationFormField
              htmlFor="integration-custom-credentials"
              label={t("form.customCredentialsLabel")}
              errorId="integration-custom-credentials-error"
              errorText={resolveErrorText(fieldErrors.customCredentialsJson)}
            >
              <Textarea
                id="integration-custom-credentials"
                name="customCredentialsJson"
                value={values.customCredentialsJson}
                onChange={(event) =>
                  onChangeField("customCredentialsJson", event.target.value)
                }
                onBlur={() => onBlurField("customCredentialsJson")}
                spellCheck={false}
                className="min-h-24 font-mono text-xs"
                aria-invalid={Boolean(fieldErrors.customCredentialsJson)}
                aria-describedby={
                  fieldErrors.customCredentialsJson
                    ? "integration-custom-credentials-error"
                    : undefined
                }
                required
              />
            </IntegrationFormField>
          )}
        </div>
      ) : null}
    </fieldset>
  );
}
