"use client";

import { useState, type FormEvent } from "react";
import {
  IntegrationStatus,
  IntegrationType,
  type CreateIntegrationRequest,
  type Integration,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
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
  InPostSenderFieldset,
  IntegrationCredentialsFieldset,
  IntegrationFormField,
} from "./integration-form-fields";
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

  const handleFieldChange = <K extends keyof IntegrationFormValues>(
    field: K,
    value: IntegrationFormValues[K],
  ) => {
    setValues((prev) => ({ ...prev, [field]: value }));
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

  const focusFirstInvalidField = (errors: IntegrationFieldErrors) => {
    const firstKey = VALIDATION_FIELD_ORDER.find(
      (key) => errors[key] !== undefined,
    );
    if (firstKey) {
      document.getElementById(VALIDATION_FIELD_ELEMENT_IDS[firstKey])?.focus();
    }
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
        focusFirstInvalidField(result.errors);
        return;
      }
      setFieldErrors({});
      onUpdate(integration.id, result.payload);
      return;
    }

    const result = validateAndBuildCreateIntegrationPayload(values);
    if (!result.valid) {
      setFieldErrors(result.errors);
      focusFirstInvalidField(result.errors);
      return;
    }

    setFieldErrors({});
    onCreate(result.payload);
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-3">
        <IntegrationFormField
          htmlFor="integration-name"
          label={t("form.nameLabel")}
          errorId="integration-name-error"
          errorText={resolveErrorText(fieldErrors.name)}
        >
          <Input
            id="integration-name"
            name="name"
            value={values.name}
            onChange={(event) => handleFieldChange("name", event.target.value)}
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
        </IntegrationFormField>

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
          <IntegrationFormField
            htmlFor="integration-custom-provider"
            label={t("form.customProviderLabel")}
            errorId="integration-custom-provider-error"
            errorText={resolveErrorText(fieldErrors.customProvider)}
          >
            <Input
              id="integration-custom-provider"
              name="customProvider"
              value={values.customProvider}
              onChange={(event) =>
                handleFieldChange("customProvider", event.target.value)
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
          </IntegrationFormField>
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
          <IntegrationFormField
            htmlFor="integration-custom-config"
            label={t("form.customConfigLabel")}
            errorId="integration-custom-config-error"
            errorText={resolveErrorText(fieldErrors.customConfigJson)}
          >
            <Textarea
              id="integration-custom-config"
              name="customConfigJson"
              value={values.customConfigJson}
              onChange={(event) =>
                handleFieldChange("customConfigJson", event.target.value)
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
          </IntegrationFormField>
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
                  handleFieldChange("sandbox", Boolean(checked))
                }
              />
              <span>{t("form.sandboxLabel")}</span>
            </label>

            {values.providerMode === "INPOST" ? (
              <InPostSenderFieldset
                values={values}
                fieldErrors={fieldErrors}
                onChangeField={handleFieldChange}
                onBlurField={handleFieldBlur}
                resolveErrorText={resolveErrorText}
              />
            ) : null}
          </div>
        )}
      </div>

      <Separator />

      <IntegrationCredentialsFieldset
        isEditMode={isEditMode}
        values={values}
        fieldErrors={fieldErrors}
        onToggleRotate={handleRotateToggle}
        onChangeField={handleFieldChange}
        onBlurField={handleFieldBlur}
        resolveErrorText={resolveErrorText}
      />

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
