"use client";

import { useState, type FormEvent } from "react";
import {
  IntegrationStatus,
  IntegrationType,
  type CreateIntegrationRequest,
  type Integration,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { LockKeyhole, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import {
  createInitialIntegrationFormValues,
  defaultTypeForProviderMode,
  validateAndBuildCreateIntegrationPayload,
  validateAndBuildUpdateIntegrationPayload,
  type CredentialFieldKey,
  type IntegrationFieldErrors,
  type IntegrationFormValues,
  type IntegrationValidationCode,
  type ProviderPresetMode,
} from "./integrations-state";

export interface IntegrationFormDialogProps {
  readonly open: boolean;
  readonly integration: Integration | null;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreate: (payload: CreateIntegrationRequest) => void;
  readonly onUpdate: (
    integrationId: string,
    payload: UpdateIntegrationRequest,
  ) => void;
}

const VALIDATION_FIELD_ELEMENT_IDS: Record<CredentialFieldKey, string> = {
  name: "integration-name",
  customProvider: "integration-custom-provider",
  accessToken: "integration-access-token",
  organizationId: "integration-organization-id",
  apiToken: "integration-api-token",
  baseUrl: "integration-base-url",
  webhookSecret: "integration-webhook-secret",
  customCredentialsJson: "integration-custom-credentials",
  customConfigJson: "integration-custom-config",
  senderName: "integration-sender-name",
  senderStreet: "integration-sender-street",
  senderBuildingNumber: "integration-sender-building",
  senderPostalCode: "integration-sender-postal",
  senderCity: "integration-sender-city",
  senderCountryCode: "integration-sender-country",
};

const VALIDATION_FIELD_ORDER: readonly CredentialFieldKey[] = [
  "name",
  "customProvider",
  "senderName",
  "senderStreet",
  "senderBuildingNumber",
  "senderPostalCode",
  "senderCity",
  "senderCountryCode",
  "accessToken",
  "organizationId",
  "apiToken",
  "baseUrl",
  "webhookSecret",
  "customCredentialsJson",
  "customConfigJson",
];

function IntegrationFormInner({
  integration,
  isPending,
  error,
  onClose,
  onCreate,
  onUpdate,
}: {
  readonly integration: Integration | null;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onClose: () => void;
  readonly onCreate: (payload: CreateIntegrationRequest) => void;
  readonly onUpdate: (
    integrationId: string,
    payload: UpdateIntegrationRequest,
  ) => void;
}) {
  const t = useTranslations("integrations");
  const tCommon = useTranslations("common");
  const isEditMode = integration !== null;

  const [values, setValues] = useState<IntegrationFormValues>(() =>
    createInitialIntegrationFormValues(integration),
  );
  const [fieldErrors, setFieldErrors] = useState<IntegrationFieldErrors>({});

  const resolveErrorText = (
    code: IntegrationValidationCode | undefined,
  ): string | undefined => {
    if (!code) {
      return undefined;
    }
    return t(`validation.${code}`);
  };

  const runValidation = (
    nextValues: IntegrationFormValues,
  ): IntegrationFieldErrors => {
    const result = integration
      ? validateAndBuildUpdateIntegrationPayload(nextValues, integration)
      : validateAndBuildCreateIntegrationPayload(nextValues);
    return result.valid ? {} : result.errors;
  };

  const handleFieldBlur = (field: CredentialFieldKey) => {
    const allErrors = runValidation(values);
    setFieldErrors((prev) => ({
      ...prev,
      [field]: allErrors[field],
    }));
  };

  const handleProviderModeChange = (nextValue: string | null) => {
    if (
      nextValue !== "ALLEGRO" &&
      nextValue !== "INPOST" &&
      nextValue !== "CUSTOM"
    ) {
      return;
    }
    const mode: ProviderPresetMode = nextValue;
    setValues((prev) => ({
      ...prev,
      providerMode: mode,
      type: defaultTypeForProviderMode(mode),
      accessToken: "",
      organizationId: "",
      apiToken: "",
      baseUrl: "",
      webhookSecret: "",
      customCredentialsJson: mode === "CUSTOM" ? '{\n  "apiKey": ""\n}' : "",
    }));
    setFieldErrors({});
  };

  const handleTypeChange = (nextValue: string | null) => {
    if (
      nextValue === IntegrationType.MARKETPLACE ||
      nextValue === IntegrationType.COURIER ||
      nextValue === IntegrationType.INVOICE
    ) {
      setValues((prev) => ({ ...prev, type: nextValue }));
    }
  };

  const handleStatusChange = (nextValue: string | null) => {
    if (
      nextValue === IntegrationStatus.ACTIVE ||
      nextValue === IntegrationStatus.INACTIVE ||
      nextValue === IntegrationStatus.ERROR
    ) {
      setValues((prev) => ({ ...prev, status: nextValue }));
    }
  };

  const handleRotateToggle = (checked: boolean) => {
    setValues((prev) => ({
      ...prev,
      rotateCredentials: checked,
      ...(checked
        ? {}
        : {
            accessToken: "",
            organizationId: "",
            apiToken: "",
            baseUrl: "",
            webhookSecret: "",
            customCredentialsJson: "",
          }),
    }));
    setFieldErrors((prev) => ({
      ...prev,
      accessToken: undefined,
      organizationId: undefined,
      apiToken: undefined,
      baseUrl: undefined,
      webhookSecret: undefined,
      customCredentialsJson: undefined,
    }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) {
      return;
    }

    if (integration) {
      const result = validateAndBuildUpdateIntegrationPayload(
        values,
        integration,
      );
      if (!result.valid) {
        setFieldErrors(result.errors);
        const firstKey = VALIDATION_FIELD_ORDER.find(
          (key) => result.errors[key] !== undefined,
        );
        if (firstKey) {
          document
            .getElementById(VALIDATION_FIELD_ELEMENT_IDS[firstKey])
            ?.focus();
        }
        return;
      }
      setFieldErrors({});
      onUpdate(integration.id, result.payload);
      return;
    }

    const result = validateAndBuildCreateIntegrationPayload(values);
    if (!result.valid) {
      setFieldErrors(result.errors);
      const firstKey = VALIDATION_FIELD_ORDER.find(
        (key) => result.errors[key] !== undefined,
      );
      if (firstKey) {
        document
          .getElementById(VALIDATION_FIELD_ELEMENT_IDS[firstKey])
          ?.focus();
      }
      return;
    }

    setFieldErrors({});
    onCreate(result.payload);
  };

  const showCredentialInputs = !isEditMode || values.rotateCredentials;

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-3">
        <div>
          <label
            htmlFor="integration-name"
            className="mb-1 block text-xs font-medium text-foreground"
          >
            {t("form.nameLabel")}
          </label>
          <Input
            id="integration-name"
            name="name"
            value={values.name}
            onChange={(event) =>
              setValues((prev) => ({ ...prev, name: event.target.value }))
            }
            onBlur={() => handleFieldBlur("name")}
            placeholder={t("form.namePlaceholder")}
            autoComplete="off"
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={
              fieldErrors.name ? "integration-name-error" : undefined
            }
            maxLength={120}
            autoFocus
            required
          />
          {fieldErrors.name ? (
            <p
              id="integration-name-error"
              className="mt-1 text-xs text-destructive"
            >
              {resolveErrorText(fieldErrors.name)}
            </p>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="integration-provider"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t("form.providerLabel")}
            </label>
            {isEditMode ? (
              <Input
                id="integration-provider"
                value={integration.provider}
                readOnly
                disabled
                className="font-mono text-xs"
              />
            ) : (
              <Select
                value={values.providerMode}
                onValueChange={handleProviderModeChange}
              >
                <SelectTrigger id="integration-provider" className="w-full">
                  <SelectValue>
                    {t(`form.providers.${values.providerMode}`)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALLEGRO">
                    {t("form.providers.ALLEGRO")}
                  </SelectItem>
                  <SelectItem value="INPOST">
                    {t("form.providers.INPOST")}
                  </SelectItem>
                  <SelectItem value="CUSTOM">
                    {t("form.providers.CUSTOM")}
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
          </div>

          <div>
            <label
              htmlFor="integration-type"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t("form.typeLabel")}
            </label>
            {isEditMode || values.providerMode !== "CUSTOM" ? (
              <Input
                id="integration-type"
                name="type"
                value={t(
                  `types.${isEditMode ? integration.type : values.type}`,
                )}
                readOnly
                disabled
              />
            ) : (
              <Select value={values.type} onValueChange={handleTypeChange}>
                <SelectTrigger id="integration-type" className="w-full">
                  <SelectValue>{t(`types.${values.type}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={IntegrationType.MARKETPLACE}>
                    {t(`types.${IntegrationType.MARKETPLACE}`)}
                  </SelectItem>
                  <SelectItem value={IntegrationType.COURIER}>
                    {t(`types.${IntegrationType.COURIER}`)}
                  </SelectItem>
                  <SelectItem value={IntegrationType.INVOICE}>
                    {t(`types.${IntegrationType.INVOICE}`)}
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {!isEditMode && values.providerMode === "CUSTOM" ? (
          <div>
            <label
              htmlFor="integration-custom-provider"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t("form.customProviderLabel")}
            </label>
            <Input
              id="integration-custom-provider"
              name="customProvider"
              value={values.customProvider}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  customProvider: event.target.value,
                }))
              }
              onBlur={() => handleFieldBlur("customProvider")}
              placeholder={t("form.customProviderPlaceholder")}
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-xs"
              aria-invalid={Boolean(fieldErrors.customProvider)}
              aria-describedby={
                fieldErrors.customProvider
                  ? "integration-custom-provider-error"
                  : undefined
              }
              maxLength={64}
              required
            />
            {fieldErrors.customProvider ? (
              <p
                id="integration-custom-provider-error"
                className="mt-1 text-xs text-destructive"
              >
                {resolveErrorText(fieldErrors.customProvider)}
              </p>
            ) : null}
          </div>
        ) : null}

        {isEditMode ? (
          <div>
            <label
              htmlFor="integration-status"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t("form.statusLabel")}
            </label>
            <Select value={values.status} onValueChange={handleStatusChange}>
              <SelectTrigger id="integration-status" className="w-full">
                <SelectValue>{t(`status.${values.status}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={IntegrationStatus.ACTIVE}>
                  {t(`status.${IntegrationStatus.ACTIVE}`)}
                </SelectItem>
                <SelectItem value={IntegrationStatus.INACTIVE}>
                  {t(`status.${IntegrationStatus.INACTIVE}`)}
                </SelectItem>
                <SelectItem value={IntegrationStatus.ERROR}>
                  {t(`status.${IntegrationStatus.ERROR}`)}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {values.providerMode === "CUSTOM" ? (
          <div>
            <label
              htmlFor="integration-custom-config"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t("form.customConfigLabel")}
            </label>
            <Textarea
              id="integration-custom-config"
              name="customConfigJson"
              value={values.customConfigJson}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  customConfigJson: event.target.value,
                }))
              }
              onBlur={() => handleFieldBlur("customConfigJson")}
              spellCheck={false}
              className="min-h-20 font-mono text-xs"
              aria-invalid={Boolean(fieldErrors.customConfigJson)}
              aria-describedby={
                fieldErrors.customConfigJson
                  ? "integration-custom-config-error"
                  : undefined
              }
            />
            {fieldErrors.customConfigJson ? (
              <p
                id="integration-custom-config-error"
                className="mt-1 text-xs text-destructive"
              >
                {resolveErrorText(fieldErrors.customConfigJson)}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <label
              htmlFor="integration-sandbox"
              className="flex cursor-pointer items-center gap-2 rounded-lg border bg-muted/30 p-2.5 text-xs font-medium text-foreground select-none"
            >
              <Checkbox
                id="integration-sandbox"
                checked={values.sandbox}
                onCheckedChange={(checked) =>
                  setValues((prev) => ({ ...prev, sandbox: Boolean(checked) }))
                }
              />
              <span>{t("form.sandboxLabel")}</span>
            </label>

            {values.providerMode === "INPOST" ? (
              <fieldset className="space-y-2.5 rounded-lg border p-3">
                <legend className="px-1 text-xs font-semibold text-foreground">
                  {t("form.senderAddress.title")}
                </legend>
                <p className="text-xs text-muted-foreground">
                  {t("form.senderAddress.description")}
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="integration-sender-name"
                      className="mb-1 block text-xs font-medium text-foreground"
                    >
                      {t("form.senderAddress.name")}
                    </label>
                    <Input
                      id="integration-sender-name"
                      name="senderName"
                      autoComplete="organization"
                      value={values.senderName}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          senderName: event.target.value,
                        }))
                      }
                      onBlur={() => handleFieldBlur("senderName")}
                      aria-invalid={Boolean(fieldErrors.senderName)}
                      aria-describedby={
                        fieldErrors.senderName
                          ? "integration-sender-name-error"
                          : undefined
                      }
                    />
                    {fieldErrors.senderName ? (
                      <p
                        id="integration-sender-name-error"
                        className="mt-1 text-xs text-destructive"
                      >
                        {resolveErrorText(fieldErrors.senderName)}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label
                      htmlFor="integration-sender-street"
                      className="mb-1 block text-xs font-medium text-foreground"
                    >
                      {t("form.senderAddress.street")}
                    </label>
                    <Input
                      id="integration-sender-street"
                      name="senderStreet"
                      autoComplete="address-line1"
                      value={values.senderStreet}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          senderStreet: event.target.value,
                        }))
                      }
                      onBlur={() => handleFieldBlur("senderStreet")}
                      aria-invalid={Boolean(fieldErrors.senderStreet)}
                      aria-describedby={
                        fieldErrors.senderStreet
                          ? "integration-sender-street-error"
                          : undefined
                      }
                    />
                    {fieldErrors.senderStreet ? (
                      <p
                        id="integration-sender-street-error"
                        className="mt-1 text-xs text-destructive"
                      >
                        {resolveErrorText(fieldErrors.senderStreet)}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label
                      htmlFor="integration-sender-building"
                      className="mb-1 block text-xs font-medium text-foreground"
                    >
                      {t("form.senderAddress.buildingNumber")}
                    </label>
                    <Input
                      id="integration-sender-building"
                      name="senderBuildingNumber"
                      autoComplete="address-line2"
                      value={values.senderBuildingNumber}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          senderBuildingNumber: event.target.value,
                        }))
                      }
                      onBlur={() => handleFieldBlur("senderBuildingNumber")}
                      aria-invalid={Boolean(fieldErrors.senderBuildingNumber)}
                      aria-describedby={
                        fieldErrors.senderBuildingNumber
                          ? "integration-sender-building-error"
                          : undefined
                      }
                    />
                    {fieldErrors.senderBuildingNumber ? (
                      <p
                        id="integration-sender-building-error"
                        className="mt-1 text-xs text-destructive"
                      >
                        {resolveErrorText(fieldErrors.senderBuildingNumber)}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label
                      htmlFor="integration-sender-postal"
                      className="mb-1 block text-xs font-medium text-foreground"
                    >
                      {t("form.senderAddress.postalCode")}
                    </label>
                    <Input
                      id="integration-sender-postal"
                      name="senderPostalCode"
                      autoComplete="postal-code"
                      spellCheck={false}
                      value={values.senderPostalCode}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          senderPostalCode: event.target.value,
                        }))
                      }
                      onBlur={() => handleFieldBlur("senderPostalCode")}
                      aria-invalid={Boolean(fieldErrors.senderPostalCode)}
                      aria-describedby={
                        fieldErrors.senderPostalCode
                          ? "integration-sender-postal-error"
                          : undefined
                      }
                    />
                    {fieldErrors.senderPostalCode ? (
                      <p
                        id="integration-sender-postal-error"
                        className="mt-1 text-xs text-destructive"
                      >
                        {resolveErrorText(fieldErrors.senderPostalCode)}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label
                      htmlFor="integration-sender-city"
                      className="mb-1 block text-xs font-medium text-foreground"
                    >
                      {t("form.senderAddress.city")}
                    </label>
                    <Input
                      id="integration-sender-city"
                      name="senderCity"
                      autoComplete="address-level2"
                      value={values.senderCity}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          senderCity: event.target.value,
                        }))
                      }
                      onBlur={() => handleFieldBlur("senderCity")}
                      aria-invalid={Boolean(fieldErrors.senderCity)}
                      aria-describedby={
                        fieldErrors.senderCity
                          ? "integration-sender-city-error"
                          : undefined
                      }
                    />
                    {fieldErrors.senderCity ? (
                      <p
                        id="integration-sender-city-error"
                        className="mt-1 text-xs text-destructive"
                      >
                        {resolveErrorText(fieldErrors.senderCity)}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label
                      htmlFor="integration-sender-country"
                      className="mb-1 block text-xs font-medium text-foreground"
                    >
                      {t("form.senderAddress.countryCode")}
                    </label>
                    <Input
                      id="integration-sender-country"
                      name="senderCountryCode"
                      autoComplete="country"
                      spellCheck={false}
                      value={values.senderCountryCode}
                      maxLength={2}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          senderCountryCode: event.target.value.toUpperCase(),
                        }))
                      }
                      onBlur={() => handleFieldBlur("senderCountryCode")}
                      aria-invalid={Boolean(fieldErrors.senderCountryCode)}
                      aria-describedby={
                        fieldErrors.senderCountryCode
                          ? "integration-sender-country-error"
                          : undefined
                      }
                    />
                    {fieldErrors.senderCountryCode ? (
                      <p
                        id="integration-sender-country-error"
                        className="mt-1 text-xs text-destructive"
                      >
                        {resolveErrorText(fieldErrors.senderCountryCode)}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label
                      htmlFor="integration-sender-phone"
                      className="mb-1 block text-xs font-medium text-foreground"
                    >
                      {t("form.senderAddress.phoneNumber")}
                    </label>
                    <Input
                      id="integration-sender-phone"
                      name="senderPhoneNumber"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={values.senderPhoneNumber}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          senderPhoneNumber: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="integration-sender-email"
                      className="mb-1 block text-xs font-medium text-foreground"
                    >
                      {t("form.senderAddress.email")}
                    </label>
                    <Input
                      id="integration-sender-email"
                      name="senderEmail"
                      type="email"
                      autoComplete="email"
                      spellCheck={false}
                      value={values.senderEmail}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          senderEmail: event.target.value,
                        }))
                      }
                    />
                  </div>
                </div>
              </fieldset>
            ) : null}
          </div>
        )}
      </div>

      <Separator />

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
              onCheckedChange={(checked) =>
                handleRotateToggle(Boolean(checked))
              }
            />
            <span>{t("form.rotateCredentialsCheckbox")}</span>
          </label>
        ) : null}

        {showCredentialInputs ? (
          <div className="space-y-3">
            {values.providerMode === "ALLEGRO" ? (
              <div>
                <label
                  htmlFor="integration-access-token"
                  className="mb-1 block text-xs font-medium text-foreground"
                >
                  {t("form.allegro.accessToken")}
                </label>
                <Input
                  id="integration-access-token"
                  name="accessToken"
                  type="password"
                  value={values.accessToken}
                  onChange={(event) =>
                    setValues((prev) => ({
                      ...prev,
                      accessToken: event.target.value,
                    }))
                  }
                  onBlur={() => handleFieldBlur("accessToken")}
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
                {fieldErrors.accessToken ? (
                  <p
                    id="integration-access-token-error"
                    className="mt-1 text-xs text-destructive"
                  >
                    {resolveErrorText(fieldErrors.accessToken)}
                  </p>
                ) : null}
              </div>
            ) : null}

            {values.providerMode === "INPOST" ? (
              <>
                <div>
                  <label
                    htmlFor="integration-organization-id"
                    className="mb-1 block text-xs font-medium text-foreground"
                  >
                    {t("form.inpost.organizationId")}
                  </label>
                  <Input
                    id="integration-organization-id"
                    name="organizationId"
                    value={values.organizationId}
                    onChange={(event) =>
                      setValues((prev) => ({
                        ...prev,
                        organizationId: event.target.value,
                      }))
                    }
                    onBlur={() => handleFieldBlur("organizationId")}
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
                  {fieldErrors.organizationId ? (
                    <p
                      id="integration-organization-id-error"
                      className="mt-1 text-xs text-destructive"
                    >
                      {resolveErrorText(fieldErrors.organizationId)}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="integration-api-token"
                    className="mb-1 block text-xs font-medium text-foreground"
                  >
                    {t("form.inpost.apiToken")}
                  </label>
                  <Input
                    id="integration-api-token"
                    name="apiToken"
                    type="password"
                    value={values.apiToken}
                    onChange={(event) =>
                      setValues((prev) => ({
                        ...prev,
                        apiToken: event.target.value,
                      }))
                    }
                    onBlur={() => handleFieldBlur("apiToken")}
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
                  {fieldErrors.apiToken ? (
                    <p
                      id="integration-api-token-error"
                      className="mt-1 text-xs text-destructive"
                    >
                      {resolveErrorText(fieldErrors.apiToken)}
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}

            {values.providerMode === "ALLEGRO" ||
            values.providerMode === "INPOST" ? (
              <>
                <div>
                  <label
                    htmlFor="integration-base-url"
                    className="mb-1 block text-xs font-medium text-foreground"
                  >
                    {t("form.baseUrlLabel")}
                  </label>
                  <Input
                    id="integration-base-url"
                    name="baseUrl"
                    type="url"
                    value={values.baseUrl}
                    onChange={(event) =>
                      setValues((prev) => ({
                        ...prev,
                        baseUrl: event.target.value,
                      }))
                    }
                    onBlur={() => handleFieldBlur("baseUrl")}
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
                  {fieldErrors.baseUrl ? (
                    <p
                      id="integration-base-url-error"
                      className="mt-1 text-xs text-destructive"
                    >
                      {resolveErrorText(fieldErrors.baseUrl)}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="integration-webhook-secret"
                    className="mb-1 block text-xs font-medium text-foreground"
                  >
                    {t("form.webhookSecretLabel")}
                  </label>
                  <Input
                    id="integration-webhook-secret"
                    name="webhookSecret"
                    type="password"
                    value={values.webhookSecret}
                    onChange={(event) =>
                      setValues((prev) => ({
                        ...prev,
                        webhookSecret: event.target.value,
                      }))
                    }
                    onBlur={() => handleFieldBlur("webhookSecret")}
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
                  {fieldErrors.webhookSecret ? (
                    <p
                      id="integration-webhook-secret-error"
                      className="mt-1 text-xs text-destructive"
                    >
                      {resolveErrorText(fieldErrors.webhookSecret)}
                    </p>
                  ) : null}
                </div>
              </>
            ) : (
              <div>
                <label
                  htmlFor="integration-custom-credentials"
                  className="mb-1 block text-xs font-medium text-foreground"
                >
                  {t("form.customCredentialsLabel")}
                </label>
                <Textarea
                  id="integration-custom-credentials"
                  name="customCredentialsJson"
                  value={values.customCredentialsJson}
                  onChange={(event) =>
                    setValues((prev) => ({
                      ...prev,
                      customCredentialsJson: event.target.value,
                    }))
                  }
                  onBlur={() => handleFieldBlur("customCredentialsJson")}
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
                {fieldErrors.customCredentialsJson ? (
                  <p
                    id="integration-custom-credentials-error"
                    className="mt-1 text-xs text-destructive"
                  >
                    {resolveErrorText(fieldErrors.customCredentialsJson)}
                  </p>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </fieldset>

      {error ? (
        <ProblemAlert error={error} title={t("form.submitErrorTitle")} />
      ) : null}

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={isPending}
          onClick={onClose}
        >
          {tCommon("cancel")}
        </Button>
        <Button type="submit" disabled={isPending}>
          {isPending
            ? t("form.saving")
            : isEditMode
              ? t("form.saveChanges")
              : t("form.createSubmit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function IntegrationFormDialog({
  open,
  integration,
  isPending,
  error,
  onOpenChange,
  onCreate,
  onUpdate,
}: IntegrationFormDialogProps) {
  const t = useTranslations("integrations");
  const isEditMode = integration !== null;

  const handleOpenChange = (nextOpen: boolean) => {
    if (!isPending) {
      onOpenChange(nextOpen);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEditMode
              ? t("form.editTitle", { name: integration.name })
              : t("form.createTitle")}
          </DialogTitle>
          <DialogDescription>
            {isEditMode
              ? t("form.editDescription")
              : t("form.createDescription")}
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <IntegrationFormInner
            key={integration?.id ?? "__create__"}
            integration={integration}
            isPending={isPending}
            error={error}
            onClose={() => handleOpenChange(false)}
            onCreate={onCreate}
            onUpdate={onUpdate}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
