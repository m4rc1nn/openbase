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
import { isApiProblemError } from "@/lib/api/errors";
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
  clientId: "integration-client-id",
  clientSecret: "integration-client-secret",
  organizationId: "integration-organization-id",
  apiToken: "integration-api-token",
  webhookSecret: "integration-webhook-secret",
  customCredentialsJson: "integration-custom-credentials",
  customConfigJson: "integration-custom-config",
};

const VALIDATION_FIELD_ORDER: readonly CredentialFieldKey[] = [
  "name",
  "customProvider",
  "clientId",
  "clientSecret",
  "organizationId",
  "apiToken",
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
      clientId: "",
      clientSecret: "",
      organizationId: "",
      apiToken: "",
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
            clientId: "",
            clientSecret: "",
            organizationId: "",
            apiToken: "",
            webhookSecret: "",
            customCredentialsJson: "",
          }),
    }));
    setFieldErrors((prev) => ({
      ...prev,
      clientId: undefined,
      clientSecret: undefined,
      organizationId: undefined,
      apiToken: undefined,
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
            value={values.name}
            onChange={(event) =>
              setValues((prev) => ({ ...prev, name: event.target.value }))
            }
            onBlur={() => handleFieldBlur("name")}
            placeholder={t("form.namePlaceholder")}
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
            {isEditMode ? (
              <Input
                id="integration-type"
                value={t(`types.${integration.type}`)}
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
              value={values.customProvider}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  customProvider: event.target.value,
                }))
              }
              onBlur={() => handleFieldBlur("customProvider")}
              placeholder={t("form.customProviderPlaceholder")}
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
              value={values.customConfigJson}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  customConfigJson: event.target.value,
                }))
              }
              onBlur={() => handleFieldBlur("customConfigJson")}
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
          <div className="flex items-center gap-2 rounded-lg border bg-muted/30 p-2.5">
            <Checkbox
              id="integration-sandbox"
              checked={values.sandbox}
              onCheckedChange={(checked) =>
                setValues((prev) => ({ ...prev, sandbox: Boolean(checked) }))
              }
            />
            <label
              htmlFor="integration-sandbox"
              className="text-xs font-medium text-foreground select-none"
            >
              {t("form.sandboxLabel")}
            </label>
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
          <div className="flex items-center gap-2 rounded-lg border border-dashed p-2.5">
            <Checkbox
              id="integration-rotate-credentials"
              checked={values.rotateCredentials}
              onCheckedChange={(checked) =>
                handleRotateToggle(Boolean(checked))
              }
            />
            <label
              htmlFor="integration-rotate-credentials"
              className="text-xs font-medium text-foreground select-none"
            >
              {t("form.rotateCredentialsCheckbox")}
            </label>
          </div>
        ) : null}

        {showCredentialInputs ? (
          <div className="space-y-3">
            {values.providerMode === "ALLEGRO" ? (
              <>
                <div>
                  <label
                    htmlFor="integration-client-id"
                    className="mb-1 block text-xs font-medium text-foreground"
                  >
                    {t("form.allegro.clientId")}
                  </label>
                  <Input
                    id="integration-client-id"
                    value={values.clientId}
                    onChange={(event) =>
                      setValues((prev) => ({
                        ...prev,
                        clientId: event.target.value,
                      }))
                    }
                    onBlur={() => handleFieldBlur("clientId")}
                    autoComplete="off"
                    aria-invalid={Boolean(fieldErrors.clientId)}
                    aria-describedby={
                      fieldErrors.clientId
                        ? "integration-client-id-error"
                        : undefined
                    }
                    required
                  />
                  {fieldErrors.clientId ? (
                    <p
                      id="integration-client-id-error"
                      className="mt-1 text-xs text-destructive"
                    >
                      {resolveErrorText(fieldErrors.clientId)}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="integration-client-secret"
                    className="mb-1 block text-xs font-medium text-foreground"
                  >
                    {t("form.allegro.clientSecret")}
                  </label>
                  <Input
                    id="integration-client-secret"
                    type="password"
                    value={values.clientSecret}
                    onChange={(event) =>
                      setValues((prev) => ({
                        ...prev,
                        clientSecret: event.target.value,
                      }))
                    }
                    onBlur={() => handleFieldBlur("clientSecret")}
                    autoComplete="new-password"
                    aria-invalid={Boolean(fieldErrors.clientSecret)}
                    aria-describedby={
                      fieldErrors.clientSecret
                        ? "integration-client-secret-error"
                        : undefined
                    }
                    required
                  />
                  {fieldErrors.clientSecret ? (
                    <p
                      id="integration-client-secret-error"
                      className="mt-1 text-xs text-destructive"
                    >
                      {resolveErrorText(fieldErrors.clientSecret)}
                    </p>
                  ) : null}
                </div>
              </>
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
                    value={values.organizationId}
                    onChange={(event) =>
                      setValues((prev) => ({
                        ...prev,
                        organizationId: event.target.value,
                      }))
                    }
                    onBlur={() => handleFieldBlur("organizationId")}
                    autoComplete="off"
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
              <div>
                <label
                  htmlFor="integration-webhook-secret"
                  className="mb-1 block text-xs font-medium text-foreground"
                >
                  {t("form.webhookSecretLabel")}
                </label>
                <Input
                  id="integration-webhook-secret"
                  type="password"
                  value={values.webhookSecret}
                  onChange={(event) =>
                    setValues((prev) => ({
                      ...prev,
                      webhookSecret: event.target.value,
                    }))
                  }
                  autoComplete="new-password"
                  placeholder={t("form.webhookSecretPlaceholder")}
                />
              </div>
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
                  value={values.customCredentialsJson}
                  onChange={(event) =>
                    setValues((prev) => ({
                      ...prev,
                      customCredentialsJson: event.target.value,
                    }))
                  }
                  onBlur={() => handleFieldBlur("customCredentialsJson")}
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
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <p className="font-medium">{t("form.submitErrorTitle")}</p>
          <p className="mt-1">
            {isApiProblemError(error)
              ? (error.detail ?? error.title)
              : error.message}
          </p>
          {isApiProblemError(error) && error.correlationId ? (
            <p className="mt-1 font-mono opacity-80">
              {tCommon("correlationId", { id: error.correlationId })}
            </p>
          ) : null}
        </div>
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
