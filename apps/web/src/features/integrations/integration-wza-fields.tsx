"use client";

import type { Integration } from "@openbase/contracts";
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
import {
  IntegrationFormField,
  type ResolveIntegrationErrorText,
} from "./integration-form-fields";
import { AddressFieldset } from "./integration-sender-fields";
import type {
  CredentialFieldKey,
  IntegrationFieldErrors,
  IntegrationFormValues,
} from "./integrations-state";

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
