"use client";

import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import {
  IntegrationFormField,
  type ResolveIntegrationErrorText,
} from "./integration-form-fields";
import type {
  CredentialFieldKey,
  IntegrationFieldErrors,
  IntegrationFormValues,
} from "./integrations-state";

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
