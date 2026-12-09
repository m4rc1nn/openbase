"use client";

import type { ReactNode } from "react";
import type { Integration } from "@openbase/contracts";
import { LockKeyhole, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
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

export interface AddressFieldsetProps {
  readonly prefix: "sender" | "pickup";
  readonly title: string;
  readonly description: string;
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
 * Reusable address fieldset supporting both senderAddress and defaultPickupAddress.
 */
export function AddressFieldset({
  prefix,
  title,
  description,
  values,
  fieldErrors,
  onChangeField,
  onBlurField,
  resolveErrorText,
}: AddressFieldsetProps) {
  const t = useTranslations("integrations");
  const isSender = prefix === "sender";

  const nameKey = isSender ? "senderName" : "pickupName";
  const streetKey = isSender ? "senderStreet" : "pickupStreet";
  const buildingKey = isSender
    ? "senderBuildingNumber"
    : "pickupBuildingNumber";
  const postalKey = isSender ? "senderPostalCode" : "pickupPostalCode";
  const cityKey = isSender ? "senderCity" : "pickupCity";
  const countryKey = isSender ? "senderCountryCode" : "pickupCountryCode";
  const phoneKey = isSender ? "senderPhoneNumber" : "pickupPhoneNumber";
  const emailKey = isSender ? "senderEmail" : "pickupEmail";

  const idPrefix = `integration-${prefix}`;

  return (
    <fieldset className="space-y-2.5 rounded-lg border p-3">
      <legend className="px-1 text-xs font-semibold text-foreground">
        {title}
      </legend>
      <p className="text-xs text-muted-foreground">{description}</p>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <IntegrationFormField
          htmlFor={`${idPrefix}-name`}
          label={t("form.senderAddress.name")}
          errorId={`${idPrefix}-name-error`}
          errorText={resolveErrorText(fieldErrors[nameKey])}
          className="sm:col-span-2"
        >
          <Input
            id={`${idPrefix}-name`}
            name={nameKey}
            autoComplete="organization"
            value={values[nameKey]}
            onChange={(event) => onChangeField(nameKey, event.target.value)}
            onBlur={() => onBlurField(nameKey)}
            aria-invalid={Boolean(fieldErrors[nameKey])}
            aria-describedby={
              fieldErrors[nameKey] ? `${idPrefix}-name-error` : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor={`${idPrefix}-street`}
          label={t("form.senderAddress.street")}
          errorId={`${idPrefix}-street-error`}
          errorText={resolveErrorText(fieldErrors[streetKey])}
        >
          <Input
            id={`${idPrefix}-street`}
            name={streetKey}
            autoComplete="address-line1"
            value={values[streetKey]}
            onChange={(event) => onChangeField(streetKey, event.target.value)}
            onBlur={() => onBlurField(streetKey)}
            aria-invalid={Boolean(fieldErrors[streetKey])}
            aria-describedby={
              fieldErrors[streetKey] ? `${idPrefix}-street-error` : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor={`${idPrefix}-building`}
          label={t("form.senderAddress.buildingNumber")}
          errorId={`${idPrefix}-building-error`}
          errorText={resolveErrorText(fieldErrors[buildingKey])}
        >
          <Input
            id={`${idPrefix}-building`}
            name={buildingKey}
            autoComplete="address-line2"
            value={values[buildingKey]}
            onChange={(event) => onChangeField(buildingKey, event.target.value)}
            onBlur={() => onBlurField(buildingKey)}
            aria-invalid={Boolean(fieldErrors[buildingKey])}
            aria-describedby={
              fieldErrors[buildingKey]
                ? `${idPrefix}-building-error`
                : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor={`${idPrefix}-postal`}
          label={t("form.senderAddress.postalCode")}
          errorId={`${idPrefix}-postal-error`}
          errorText={resolveErrorText(fieldErrors[postalKey])}
        >
          <Input
            id={`${idPrefix}-postal`}
            name={postalKey}
            autoComplete="postal-code"
            spellCheck={false}
            value={values[postalKey]}
            onChange={(event) => onChangeField(postalKey, event.target.value)}
            onBlur={() => onBlurField(postalKey)}
            aria-invalid={Boolean(fieldErrors[postalKey])}
            aria-describedby={
              fieldErrors[postalKey] ? `${idPrefix}-postal-error` : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor={`${idPrefix}-city`}
          label={t("form.senderAddress.city")}
          errorId={`${idPrefix}-city-error`}
          errorText={resolveErrorText(fieldErrors[cityKey])}
        >
          <Input
            id={`${idPrefix}-city`}
            name={cityKey}
            autoComplete="address-level2"
            value={values[cityKey]}
            onChange={(event) => onChangeField(cityKey, event.target.value)}
            onBlur={() => onBlurField(cityKey)}
            aria-invalid={Boolean(fieldErrors[cityKey])}
            aria-describedby={
              fieldErrors[cityKey] ? `${idPrefix}-city-error` : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor={`${idPrefix}-country`}
          label={t("form.senderAddress.countryCode")}
          errorId={`${idPrefix}-country-error`}
          errorText={resolveErrorText(fieldErrors[countryKey])}
        >
          <Input
            id={`${idPrefix}-country`}
            name={countryKey}
            autoComplete="country"
            spellCheck={false}
            value={values[countryKey]}
            maxLength={2}
            onChange={(event) =>
              onChangeField(countryKey, event.target.value.toUpperCase())
            }
            onBlur={() => onBlurField(countryKey)}
            aria-invalid={Boolean(fieldErrors[countryKey])}
            aria-describedby={
              fieldErrors[countryKey] ? `${idPrefix}-country-error` : undefined
            }
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor={`${idPrefix}-phone`}
          label={t("form.senderAddress.phoneNumber")}
        >
          <Input
            id={`${idPrefix}-phone`}
            name={phoneKey}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={values[phoneKey]}
            onChange={(event) => onChangeField(phoneKey, event.target.value)}
          />
        </IntegrationFormField>

        <IntegrationFormField
          htmlFor={`${idPrefix}-email`}
          label={t("form.senderAddress.email")}
          className="sm:col-span-2"
        >
          <Input
            id={`${idPrefix}-email`}
            name={emailKey}
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={values[emailKey]}
            onChange={(event) => onChangeField(emailKey, event.target.value)}
          />
        </IntegrationFormField>
      </div>
    </fieldset>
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
export function InPostSenderFieldset(props: InPostSenderFieldsetProps) {
  const t = useTranslations("integrations");
  return (
    <AddressFieldset
      prefix="sender"
      title={t("form.senderAddress.title")}
      description={t("form.senderAddress.description")}
      {...props}
    />
  );
}

export interface AllegroWzaConfigFieldsetProps {
  readonly values: IntegrationFormValues;
  readonly fieldErrors: IntegrationFieldErrors;
  readonly activeAllegroMarketplaces: readonly Integration[];
  readonly busyMarketplaceIds?: ReadonlySet<string>;
  readonly onChangeField: <K extends keyof IntegrationFormValues>(
    field: K,
    value: IntegrationFormValues[K],
  ) => void;
  readonly onBlurField: (field: CredentialFieldKey) => void;
  readonly resolveErrorText: ResolveIntegrationErrorText;
}

/**
 * Renders the configuration fieldset for Wysylam z Allegro (ALLEGRO_WZA),
 * linking to an existing active Allegro Marketplace integration instead of creating a second OAuth2 flow.
 */
export function AllegroWzaConfigFieldset({
  values,
  fieldErrors,
  activeAllegroMarketplaces,
  busyMarketplaceIds,
  onChangeField,
  onBlurField,
  resolveErrorText,
}: AllegroWzaConfigFieldsetProps) {
  const t = useTranslations("integrations");
  const selectedMarketplace = activeAllegroMarketplaces.find(
    (item) => item.id === values.linkedMarketplaceIntegrationId,
  );
  const hasOverrideErrors = Boolean(
    fieldErrors.senderName ||
    fieldErrors.senderStreet ||
    fieldErrors.senderBuildingNumber ||
    fieldErrors.senderPostalCode ||
    fieldErrors.senderCity ||
    fieldErrors.senderCountryCode ||
    fieldErrors.pickupName ||
    fieldErrors.pickupStreet ||
    fieldErrors.pickupBuildingNumber ||
    fieldErrors.pickupPostalCode ||
    fieldErrors.pickupCity ||
    fieldErrors.pickupCountryCode ||
    fieldErrors.codIban ||
    fieldErrors.defaultAdditionalPropertiesJson,
  );

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
        <label
          htmlFor="wza-linked-marketplace"
          className="block text-xs font-semibold text-foreground"
        >
          {t("form.wza.linkedMarketplaceLabel")}
        </label>
        <p className="text-xs text-muted-foreground">
          {t("form.wza.linkedMarketplaceDescription")}
        </p>

        {activeAllegroMarketplaces.length === 0 ? (
          <p
            role="alert"
            className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200"
          >
            {t("form.wza.noActiveMarketplace")}
          </p>
        ) : (
          <Select
            value={values.linkedMarketplaceIntegrationId}
            onValueChange={(val) => {
              if (val) {
                onChangeField("linkedMarketplaceIntegrationId", val);
              }
            }}
          >
            <SelectTrigger
              id="wza-linked-marketplace"
              className="w-full"
              aria-invalid={Boolean(fieldErrors.linkedMarketplaceIntegrationId)}
            >
              <SelectValue>
                {selectedMarketplace
                  ? selectedMarketplace.name
                  : t("form.wza.linkedMarketplacePlaceholder")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {activeAllegroMarketplaces.map((item) => {
                const isBusy = busyMarketplaceIds?.has(item.id) ?? false;
                return (
                  <SelectItem key={item.id} value={item.id} disabled={isBusy}>
                    {isBusy
                      ? t("form.wza.marketplaceAlreadyHasWza", {
                          name: item.name,
                        })
                      : item.name}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        )}

        {fieldErrors.linkedMarketplaceIntegrationId ? (
          <p className="text-xs text-destructive">
            {resolveErrorText(fieldErrors.linkedMarketplaceIntegrationId)}
          </p>
        ) : null}
      </div>

      <details
        open={hasOverrideErrors ? true : undefined}
        className="rounded-lg border p-3"
      >
        <summary className="cursor-pointer text-xs font-medium text-foreground">
          {t("form.wza.overridesToggle")}
        </summary>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t("form.wza.overridesNotice")}
        </p>

        <div className="mt-3 space-y-3">
          <AddressFieldset
            prefix="sender"
            title={t("form.wza.senderOverrideTitle")}
            description={t("form.wza.senderOverrideDescription")}
            values={values}
            fieldErrors={fieldErrors}
            onChangeField={onChangeField}
            onBlurField={onBlurField}
            resolveErrorText={resolveErrorText}
          />

          <div className="space-y-2.5 rounded-lg border p-3">
            <label
              htmlFor="wza-same-pickup-address"
              className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground select-none"
            >
              <Checkbox
                id="wza-same-pickup-address"
                checked={values.useSamePickupAddress}
                onCheckedChange={(checked) =>
                  onChangeField("useSamePickupAddress", Boolean(checked))
                }
              />
              <span>{t("form.wza.useSamePickupAddressLabel")}</span>
            </label>

            {!values.useSamePickupAddress ? (
              <AddressFieldset
                prefix="pickup"
                title={t("form.wza.pickupAddressTitle")}
                description={t("form.wza.pickupAddressDescription")}
                values={values}
                fieldErrors={fieldErrors}
                onChangeField={onChangeField}
                onBlurField={onBlurField}
                resolveErrorText={resolveErrorText}
              />
            ) : null}
          </div>

          <fieldset className="space-y-2.5 rounded-lg border p-3">
            <legend className="px-1 text-xs font-semibold text-foreground">
              {t("form.wza.codTitle")}
            </legend>
            <p className="text-xs text-muted-foreground">
              {t("form.wza.codDescription")}
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <IntegrationFormField
                htmlFor="wza-cod-iban"
                label={t("form.wza.codIbanLabel")}
                errorId="wza-cod-iban-error"
                errorText={resolveErrorText(fieldErrors.codIban)}
              >
                <Input
                  id="wza-cod-iban"
                  name="codIban"
                  value={values.codIban}
                  onChange={(event) =>
                    onChangeField("codIban", event.target.value)
                  }
                  onBlur={() => onBlurField("codIban")}
                  spellCheck={false}
                  placeholder="PL61109010140000071219812874"
                  aria-invalid={Boolean(fieldErrors.codIban)}
                  aria-describedby={
                    fieldErrors.codIban ? "wza-cod-iban-error" : undefined
                  }
                />
              </IntegrationFormField>

              <IntegrationFormField
                htmlFor="wza-cod-owner"
                label={t("form.wza.codOwnerNameLabel")}
              >
                <Input
                  id="wza-cod-owner"
                  name="codOwnerName"
                  value={values.codOwnerName}
                  onChange={(event) =>
                    onChangeField("codOwnerName", event.target.value)
                  }
                  maxLength={100}
                />
              </IntegrationFormField>
            </div>
          </fieldset>

          <IntegrationFormField
            htmlFor="wza-credentials-id"
            label={t("form.wza.wzaCredentialsIdLabel")}
          >
            <Input
              id="wza-credentials-id"
              name="wzaCredentialsId"
              value={values.wzaCredentialsId}
              onChange={(event) =>
                onChangeField("wzaCredentialsId", event.target.value)
              }
              spellCheck={false}
              placeholder={t("form.wza.wzaCredentialsIdPlaceholder")}
            />
          </IntegrationFormField>

          <IntegrationFormField
            htmlFor="wza-text-on-label"
            label={t("form.wza.textOnLabelTemplateLabel")}
          >
            <Input
              id="wza-text-on-label"
              name="textOnLabelTemplate"
              value={values.textOnLabelTemplate}
              onChange={(event) =>
                onChangeField("textOnLabelTemplate", event.target.value)
              }
              maxLength={100}
              placeholder={t("form.wza.textOnLabelTemplatePlaceholder")}
            />
          </IntegrationFormField>

          <IntegrationFormField
            htmlFor="wza-additional-services"
            label={t("form.wza.additionalServicesLabel")}
          >
            <Input
              id="wza-additional-services"
              name="defaultAdditionalServicesText"
              value={values.defaultAdditionalServicesText}
              onChange={(event) =>
                onChangeField(
                  "defaultAdditionalServicesText",
                  event.target.value,
                )
              }
              spellCheck={false}
              placeholder="sendingAtPoint"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {t("form.wza.additionalServicesHint")}
            </p>
          </IntegrationFormField>

          <IntegrationFormField
            htmlFor="wza-additional-properties"
            label={t("form.wza.additionalPropertiesLabel")}
            errorId="wza-additional-properties-error"
            errorText={resolveErrorText(
              fieldErrors.defaultAdditionalPropertiesJson,
            )}
          >
            <Textarea
              id="wza-additional-properties"
              name="defaultAdditionalPropertiesJson"
              value={values.defaultAdditionalPropertiesJson}
              onChange={(event) =>
                onChangeField(
                  "defaultAdditionalPropertiesJson",
                  event.target.value,
                )
              }
              onBlur={() => onBlurField("defaultAdditionalPropertiesJson")}
              spellCheck={false}
              className="min-h-16 font-mono text-xs"
              placeholder='{"inpost#sendingMethod": "parcel_locker"}'
              aria-invalid={Boolean(
                fieldErrors.defaultAdditionalPropertiesJson,
              )}
              aria-describedby={
                fieldErrors.defaultAdditionalPropertiesJson
                  ? "wza-additional-properties-error"
                  : undefined
              }
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {t("form.wza.additionalPropertiesHint")}
            </p>
          </IntegrationFormField>
        </div>
      </details>
    </div>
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
