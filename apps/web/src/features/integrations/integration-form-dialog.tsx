"use client";

import { useState, type FormEvent } from "react";
import {
  IntegrationStatus,
  IntegrationType,
  type CreateIntegrationRequest,
  type Integration,
  type ProviderAuthMode,
  type ProviderField,
  type ProviderManifest,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { ExternalLink, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { SegmentedControl } from "@/components/openbase/segmented-control";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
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
import { DeclarativeFieldRenderer } from "./declarative-field-renderer";
import {
  buildCreatePayloadFromManifest,
  buildDefaultFieldValues,
  buildUpdatePayloadFromManifest,
  createInitialDeclarativeFormState,
  CUSTOM_PROVIDER_ID,
  isFieldVisibleForMode,
  type DeclarativeFormState,
  type FieldValue,
  type IntegrationFormValidationMessages,
} from "./declarative-form-state";
import {
  useIntegrationProvidersQuery,
  useStartProviderOAuthMutation,
} from "./use-integrations-queries";

export interface IntegrationFormDialogProps {
  readonly open: boolean;
  readonly integration: Integration | null;
  readonly providers?: readonly ProviderManifest[];
  readonly availableIntegrations?: readonly Integration[];
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreate: (payload: CreateIntegrationRequest) => void;
  readonly onUpdate: (
    integrationId: string,
    payload: UpdateIntegrationRequest,
  ) => void;
}

const INTEGRATION_TYPE_BY_VALUE: Readonly<Record<string, IntegrationType>> = {
  MARKETPLACE: IntegrationType.MARKETPLACE,
  COURIER: IntegrationType.COURIER,
  INVOICE: IntegrationType.INVOICE,
};

const INTEGRATION_STATUS_BY_VALUE: Readonly<Record<string, IntegrationStatus>> =
  {
    ACTIVE: IntegrationStatus.ACTIVE,
    INACTIVE: IntegrationStatus.INACTIVE,
    ERROR: IntegrationStatus.ERROR,
  };

const ADVANCED_FIELD_KEYS = new Set<string>([
  "sandbox",
  "baseUrl",
  "webhookSecret",
  "wzaCredentialsId",
  "textOnLabelTemplate",
]);

function isAdvancedField(
  field: ProviderField,
  authMode: ProviderAuthMode,
): boolean {
  if (field.advanced !== undefined) {
    return field.advanced;
  }
  if (ADVANCED_FIELD_KEYS.has(field.key)) {
    return true;
  }
  return (
    authMode === "oauth2" &&
    (field.key === "clientId" || field.key === "clientSecret")
  );
}

function IntegrationFormInner({
  integration,
  providers,
  availableIntegrations = [],
  isPending,
  error,
  onClose,
  onCreate,
  onUpdate,
}: {
  readonly integration: Integration | null;
  readonly providers: readonly ProviderManifest[];
  readonly availableIntegrations?: readonly Integration[];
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

  const [state, setState] = useState<DeclarativeFormState>(() =>
    createInitialDeclarativeFormState(providers, integration),
  );
  const [fieldErrors, setFieldErrors] = useState<
    Readonly<Record<string, string>>
  >({});

  const startOAuthMutation = useStartProviderOAuthMutation();

  const selectedManifest =
    providers.find((p) => p.id === state.providerId) ?? null;
  const supportsOAuth = Boolean(
    selectedManifest?.auth.modes.includes("oauth2"),
  );
  const supportsManual =
    !selectedManifest || selectedManifest.auth.modes.includes("manual");

  const handleProviderChange = (nextProviderId: string | null) => {
    if (nextProviderId === null) return;
    const nextManifest = providers.find((p) => p.id === nextProviderId) ?? null;
    const nextAuthMode: ProviderAuthMode =
      nextManifest?.auth.modes[0] ?? "manual";
    setState((prev) => ({
      ...prev,
      providerId: nextProviderId,
      type: nextManifest?.type ?? prev.type,
      authMode: nextAuthMode,
      fieldValues: buildDefaultFieldValues(nextManifest, null),
    }));
    setFieldErrors({});
    startOAuthMutation.reset();
  };

  const handleFieldChange = (key: string, nextValue: FieldValue) => {
    setState((prev) => ({
      ...prev,
      fieldValues: { ...prev.fieldValues, [key]: nextValue },
    }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)),
      );
    }
  };

  const handleStartOAuth = () => {
    if (!selectedManifest) return;
    const clientIdVal = state.fieldValues["clientId"];
    const clientSecretVal = state.fieldValues["clientSecret"];
    const sandboxVal = state.fieldValues["sandbox"];
    const redirectUri =
      selectedManifest.auth.defaultRedirectUri ??
      `${window.location.origin}/integrations/${encodeURIComponent(selectedManifest.id.toLowerCase())}/callback`;

    startOAuthMutation.mutate(
      {
        provider: selectedManifest.id,
        payload: {
          name: state.name.trim() || selectedManifest.displayName,
          sandbox: sandboxVal === true,
          redirectUri,
          ...(integration ? { integrationId: integration.id } : {}),
          ...(typeof clientIdVal === "string" && clientIdVal.trim()
            ? { clientId: clientIdVal.trim() }
            : {}),
          ...(typeof clientSecretVal === "string" && clientSecretVal.trim()
            ? { clientSecret: clientSecretVal.trim() }
            : {}),
        },
      },
      {
        onSuccess: (res) => {
          window.location.assign(res.authorizeUrl);
        },
      },
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationMessages: IntegrationFormValidationMessages = {
      requiredField: (field) => t("validation.fieldRequired", { field }),
      nameRequired: t("validation.nameRequired"),
      providerRequired: t("validation.providerRequired"),
      jsonObject: (field) => t("validation.fieldJsonNotObject", { field }),
      jsonInvalid: (field) => t("validation.fieldInvalidJson", { field }),
      jsonEmptyObject: t("validation.credentialsEmptyObject"),
      addressRequired: (field) => t("validation.addressRequired", { field }),
      invalidIban: t("validation.invalidIban"),
      invalidUrl: t("validation.invalidUrl"),
      credentialsJsonLabel: t("form.customCredentialsJson"),
      configJsonLabel: t("form.customConfigJson"),
    };
    if (isEditMode) {
      const result = buildUpdatePayloadFromManifest(
        state,
        selectedManifest,
        validationMessages,
      );
      if (!result.ok) {
        setFieldErrors(result.fieldErrors);
        return;
      }
      setFieldErrors({});
      onUpdate(integration.id, result.payload);
      return;
    }

    const result = buildCreatePayloadFromManifest(
      state,
      selectedManifest,
      validationMessages,
    );
    if (!result.ok) {
      setFieldErrors(result.fieldErrors);
      return;
    }
    setFieldErrors({});
    onCreate(result.payload);
  };

  const visibleFields = selectedManifest
    ? selectedManifest.fields.filter((field) =>
        isFieldVisibleForMode(field, state.authMode),
      )
    : [];
  const basicFields = visibleFields.filter(
    (field) => !isAdvancedField(field, state.authMode),
  );
  const advancedFields = visibleFields.filter((field) =>
    isAdvancedField(field, state.authMode),
  );
  const hasAdvancedError = advancedFields.some((field) =>
    Boolean(fieldErrors[field.key]),
  );
  const hasNonDefaultAdvancedValue =
    isEditMode &&
    advancedFields.some((field) => {
      const val = state.fieldValues[field.key];
      if (field.kind === "boolean") {
        return typeof field.defaultValue === "boolean"
          ? val !== field.defaultValue
          : val === true;
      }
      if (typeof val === "string") {
        return val.trim().length > 0;
      }
      return false;
    });
  const [advancedOpen, setAdvancedOpen] = useState(hasNonDefaultAdvancedValue);

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <DialogBody className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="integration-provider"
            className="text-xs font-medium text-foreground"
          >
            {t("form.providerLabel")}
          </label>
          <Select
            value={state.providerId}
            disabled={isEditMode}
            onValueChange={handleProviderChange}
          >
            <SelectTrigger id="integration-provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {providers.map((manifest) => (
                <SelectItem key={manifest.id} value={manifest.id}>
                  {manifest.displayName} ({t(`types.${manifest.type}`)})
                </SelectItem>
              ))}
              <SelectItem value={CUSTOM_PROVIDER_ID}>
                {t("form.providers.CUSTOM")}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        {!selectedManifest ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="integration-custom-provider"
                className="text-xs font-medium text-foreground"
              >
                {t("form.customProviderLabel")} *
              </label>
              <Input
                id="integration-custom-provider"
                value={state.customProvider}
                disabled={isEditMode}
                placeholder="SHOPIFY"
                onChange={(e) =>
                  setState((prev) => ({
                    ...prev,
                    customProvider: e.target.value,
                  }))
                }
              />
              {fieldErrors["customProvider"] ? (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors["customProvider"]}
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="integration-type"
                className="text-xs font-medium text-foreground"
              >
                {t("form.typeLabel")}
              </label>
              <Select
                value={state.type}
                disabled={isEditMode}
                onValueChange={(nextType) => {
                  if (nextType === null) return;
                  const resolved = INTEGRATION_TYPE_BY_VALUE[nextType];
                  if (resolved) {
                    setState((prev) => ({
                      ...prev,
                      type: resolved,
                    }));
                  }
                }}
              >
                <SelectTrigger id="integration-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={IntegrationType.MARKETPLACE}>
                    {t("types.MARKETPLACE")}
                  </SelectItem>
                  <SelectItem value={IntegrationType.COURIER}>
                    {t("types.COURIER")}
                  </SelectItem>
                  <SelectItem value={IntegrationType.INVOICE}>
                    {t("types.INVOICE")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label
            htmlFor="integration-name"
            className="text-xs font-medium text-foreground"
          >
            {t("form.nameLabel")} *
          </label>
          <Input
            id="integration-name"
            value={state.name}
            placeholder={
              selectedManifest?.displayName ?? t("form.nameDefaultPlaceholder")
            }
            aria-invalid={Boolean(fieldErrors["name"])}
            onChange={(e) =>
              setState((prev) => ({ ...prev, name: e.target.value }))
            }
          />
          {fieldErrors["name"] ? (
            <p role="alert" className="text-xs text-destructive">
              {fieldErrors["name"]}
            </p>
          ) : null}
        </div>

        {isEditMode ? (
          <div className="space-y-1.5">
            <label
              htmlFor="integration-status"
              className="text-xs font-medium text-foreground"
            >
              {t("form.statusLabel")}
            </label>
            <Select
              value={state.status}
              onValueChange={(nextStatus) => {
                if (nextStatus === null) return;
                const resolved = INTEGRATION_STATUS_BY_VALUE[nextStatus];
                if (resolved) {
                  setState((prev) => ({
                    ...prev,
                    status: resolved,
                  }));
                }
              }}
            >
              <SelectTrigger id="integration-status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={IntegrationStatus.ACTIVE}>
                  {t("status.ACTIVE")}
                </SelectItem>
                <SelectItem value={IntegrationStatus.INACTIVE}>
                  {t("status.INACTIVE")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {supportsOAuth && supportsManual ? (
          <SegmentedControl
            ariaLabel={t("form.authModeAriaLabel")}
            fullWidth
            value={state.authMode}
            onChange={(nextMode) =>
              setState((prev) => ({ ...prev, authMode: nextMode }))
            }
            options={[
              { value: "oauth2", label: t("form.authModes.oauth2") },
              { value: "manual", label: t("form.authModes.manual") },
            ]}
          />
        ) : null}

        <Separator />

        {selectedManifest ? (
          <div className="space-y-3">
            {basicFields.map((field) => (
              <DeclarativeFieldRenderer
                key={field.key}
                field={field}
                value={state.fieldValues[field.key]}
                error={fieldErrors[field.key]}
                isEditMode={isEditMode}
                availableIntegrations={availableIntegrations}
                onChange={handleFieldChange}
              />
            ))}
            {advancedFields.length > 0 ? (
              <details
                open={advancedOpen || hasAdvancedError}
                onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
                className="rounded-lg border bg-muted/20 px-3 py-2.5"
              >
                <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
                  {t("form.advancedSettings")}
                </summary>
                <div className="mt-3 space-y-3">
                  {advancedFields.map((field) => (
                    <DeclarativeFieldRenderer
                      key={field.key}
                      field={field}
                      value={state.fieldValues[field.key]}
                      error={fieldErrors[field.key]}
                      isEditMode={isEditMode}
                      availableIntegrations={availableIntegrations}
                      onChange={handleFieldChange}
                    />
                  ))}
                </div>
              </details>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="integration-custom-credentials"
                className="text-xs font-medium text-foreground"
              >
                {t("form.customCredentialsJson")}
                {isEditMode ? "" : " *"}
              </label>
              <Textarea
                id="integration-custom-credentials"
                value={state.customCredentialsJson}
                placeholder={
                  isEditMode
                    ? t("form.customCredentialsPlaceholder")
                    : '{"apiKey": "..."}'
                }
                rows={4}
                className="font-mono text-xs"
                onChange={(e) =>
                  setState((prev) => ({
                    ...prev,
                    customCredentialsJson: e.target.value,
                  }))
                }
              />
              {fieldErrors["customCredentialsJson"] ? (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors["customCredentialsJson"]}
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="integration-custom-config"
                className="text-xs font-medium text-foreground"
              >
                {t("form.customConfigJson")}
              </label>
              <Textarea
                id="integration-custom-config"
                value={state.customConfigJson}
                rows={3}
                className="font-mono text-xs"
                onChange={(e) =>
                  setState((prev) => ({
                    ...prev,
                    customConfigJson: e.target.value,
                  }))
                }
              />
              {fieldErrors["customConfigJson"] ? (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors["customConfigJson"]}
                </p>
              ) : null}
            </div>
          </div>
        )}

        {startOAuthMutation.error ? (
          <ProblemAlert error={startOAuthMutation.error} />
        ) : null}
        {error ? <ProblemAlert error={error} /> : null}
      </DialogBody>

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {tCommon("cancel")}
        </Button>
        {supportsOAuth && state.authMode === "oauth2" && selectedManifest ? (
          <Button
            type="button"
            disabled={startOAuthMutation.isPending}
            onClick={handleStartOAuth}
          >
            {startOAuthMutation.isPending ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <ExternalLink aria-hidden="true" className="size-4" />
            )}
            <span>
              {isEditMode
                ? t("form.reconnectProvider", {
                    provider: selectedManifest.displayName,
                  })
                : t("form.connectProvider", {
                    provider: selectedManifest.displayName,
                  })}
            </span>
          </Button>
        ) : (
          <Button type="submit" disabled={isPending}>
            {isPending ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            ) : null}
            <span>
              {isEditMode ? t("form.saveChanges") : t("actions.addIntegration")}
            </span>
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

export function IntegrationFormDialog({
  open,
  integration,
  providers: providersProp,
  availableIntegrations = [],
  isPending,
  error,
  onOpenChange,
  onCreate,
  onUpdate,
}: IntegrationFormDialogProps) {
  const t = useTranslations("integrations");
  const providersQuery = useIntegrationProvidersQuery(
    open && providersProp === undefined,
  );
  const providers = providersProp ?? providersQuery.data?.data ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent layout="sticky" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {integration
              ? t("form.editTitle", { name: integration.name })
              : t("form.createTitle")}
          </DialogTitle>
          <DialogDescription>
            {integration
              ? t("form.editDescription")
              : t("form.createDescription")}
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <IntegrationFormInner
            key={`${integration?.id ?? "new"}:${providers.length}`}
            integration={integration}
            providers={providers}
            availableIntegrations={availableIntegrations}
            isPending={isPending}
            error={error}
            onClose={() => onOpenChange(false)}
            onCreate={onCreate}
            onUpdate={onUpdate}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
