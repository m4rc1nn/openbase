"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  isRole,
  PERMISSIONS,
  ROLE_SCOPE_PRESETS,
  ROLES,
  type Permission,
  type Role,
} from "@openbase/authorization";
import type {
  CreateApiKeyRequest,
  CreateApiKeyResponse,
} from "@openbase/contracts";
import { AlertTriangle, Check, Copy, KeyRound } from "lucide-react";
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
import {
  classifyApiKeysError,
  createInitialApiKeyFormValues,
  validateCreateApiKeyForm,
  type ApiKeyFieldErrors,
  type ApiKeyFieldKey,
  type ApiKeyValidationCode,
  type CreateApiKeyFormValues,
} from "./api-keys-state";

export interface CreateApiKeyDialogProps {
  readonly open: boolean;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly createdResult: CreateApiKeyResponse | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreate: (payload: CreateApiKeyRequest) => void;
}

const FIRST_SCOPE_ID = `api-key-scope-${(PERMISSIONS[0] ?? "orders:read").replace(":", "-")}`;

const VALIDATION_ELEMENT_IDS: Record<ApiKeyFieldKey, string> = {
  name: "api-key-name",
  role: "api-key-role",
  scopes: FIRST_SCOPE_ID,
  expiresAt: "api-key-expires-at",
};

const VALIDATION_FIELD_ORDER: readonly ApiKeyFieldKey[] = [
  "name",
  "role",
  "scopes",
  "expiresAt",
];

function SecretRevealView({
  createdResult,
  confirmCloseWithoutCopy,
  onCopied,
  onDone,
  onCancelDiscard,
  onConfirmDiscard,
}: {
  readonly createdResult: CreateApiKeyResponse;
  readonly confirmCloseWithoutCopy: boolean;
  readonly onCopied: () => void;
  readonly onDone: () => void;
  readonly onCancelDiscard: () => void;
  readonly onConfirmDiscard: () => void;
}) {
  const t = useTranslations("apiKeys");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const [liveMessage, setLiveMessage] = useState("");
  const lastAnnouncedRef = useRef("");
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const announce = (baseMessage: string, status: "copied" | "failed") => {
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
    }
    setCopyStatus(status);
    const nextMessage =
      baseMessage === lastAnnouncedRef.current
        ? `${baseMessage}\u00A0`
        : baseMessage;
    lastAnnouncedRef.current = nextMessage;
    setLiveMessage(nextMessage);

    resetTimerRef.current = setTimeout(() => {
      setCopyStatus("idle");
      setLiveMessage("");
    }, 2500);
  };

  const handleCopy = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        announce(t("reveal.copyFailed"), "failed");
        return;
      }
      await navigator.clipboard.writeText(createdResult.plaintextKey);
      onCopied();
      announce(t("reveal.copied"), "copied");
    } catch {
      announce(t("reveal.copyFailed"), "failed");
    }
  };

  return (
    <div className="space-y-4">
      <div
        role="alert"
        className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
      >
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>{t("reveal.oneTimeWarning")}</p>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium text-foreground">
          {t("reveal.keyLabel", { name: createdResult.apiKey.name })}
        </p>

        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-3">
          <code
            id="created-api-key-plaintext"
            className="min-w-0 flex-1 break-all font-mono text-xs text-foreground select-all"
          >
            {createdResult.plaintextKey}
          </code>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void handleCopy();
              }}
              aria-label={t("reveal.copyAria")}
              data-copied={copyStatus === "copied" ? "" : undefined}
              data-failed={copyStatus === "failed" ? "" : undefined}
            >
              {copyStatus === "copied" ? (
                <Check
                  aria-hidden="true"
                  className="size-3.5 text-emerald-600"
                />
              ) : (
                <Copy aria-hidden="true" className="size-3.5" />
              )}
              <span>{t("reveal.copyButton")}</span>
            </Button>

            <span
              role="status"
              aria-live="polite"
              className={
                copyStatus === "failed"
                  ? "text-xs font-medium text-destructive"
                  : "text-xs font-medium text-emerald-700 dark:text-emerald-300"
              }
            >
              {liveMessage}
            </span>
          </div>
        </div>
      </div>

      {confirmCloseWithoutCopy ? (
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <div className="space-y-1">
            <p className="font-medium">{t("reveal.closeWarningTitle")}</p>
            <p>{t("reveal.closeWarningDescription")}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              autoFocus
              onClick={onCancelDiscard}
            >
              {t("reveal.keepOpenButton")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={onConfirmDiscard}
            >
              {t("reveal.confirmCloseButton")}
            </Button>
          </div>
        </div>
      ) : (
        <DialogFooter>
          <Button type="button" autoFocus onClick={onDone}>
            {t("reveal.doneButton")}
          </Button>
        </DialogFooter>
      )}
    </div>
  );
}

function CreateApiKeyFormInner({
  isPending,
  error,
  onClose,
  onCreate,
}: {
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onClose: () => void;
  readonly onCreate: (payload: CreateApiKeyRequest) => void;
}) {
  const t = useTranslations("apiKeys");
  const tCommon = useTranslations("common");

  const [values, setValues] = useState<CreateApiKeyFormValues>(() =>
    createInitialApiKeyFormValues(),
  );
  const [fieldErrors, setFieldErrors] = useState<ApiKeyFieldErrors>({});
  const [disallowedScopes, setDisallowedScopes] = useState<
    readonly Permission[]
  >([]);

  const resolveErrorText = (
    code: ApiKeyValidationCode | undefined,
  ): string | undefined => {
    if (!code) {
      return undefined;
    }
    if (code === "disallowedScopesForRole") {
      return t("validation.disallowedScopesForRole", {
        role: t(`roles.${values.role}`),
        scopes: disallowedScopes.join(", "),
      });
    }
    return t(`validation.${code}`);
  };

  const handleRoleChange = (nextRoleValue: string | null) => {
    if (!nextRoleValue || !isRole(nextRoleValue)) {
      return;
    }
    const nextRole: Role = nextRoleValue;
    setValues((prev) => ({
      ...prev,
      role: nextRole,
      scopes: [...ROLE_SCOPE_PRESETS[nextRole]],
    }));
    setDisallowedScopes([]);
    setFieldErrors((prev) => ({ ...prev, scopes: undefined }));
  };

  const handleApplyPreset = () => {
    setValues((prev) => ({
      ...prev,
      scopes: [...ROLE_SCOPE_PRESETS[prev.role]],
    }));
    setDisallowedScopes([]);
    setFieldErrors((prev) => ({ ...prev, scopes: undefined }));
  };

  const handleToggleScope = (scope: Permission, checked: boolean) => {
    const nextScopes = checked
      ? values.scopes.includes(scope)
        ? values.scopes
        : [...values.scopes, scope]
      : values.scopes.filter((item) => item !== scope);

    const nextValues: CreateApiKeyFormValues = {
      ...values,
      scopes: nextScopes,
    };
    setValues(nextValues);

    const result = validateCreateApiKeyForm(nextValues);
    if (result.valid) {
      setDisallowedScopes([]);
      setFieldErrors((prev) => ({ ...prev, scopes: undefined }));
    } else {
      setDisallowedScopes(result.disallowedScopes);
      setFieldErrors((prev) => ({ ...prev, scopes: result.errors.scopes }));
    }
  };

  const handleFieldBlur = (field: ApiKeyFieldKey) => {
    const result = validateCreateApiKeyForm(values);
    if (result.valid) {
      setDisallowedScopes([]);
      setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
      return;
    }
    if (field === "scopes") {
      setDisallowedScopes(result.disallowedScopes);
    }
    setFieldErrors((prev) => ({ ...prev, [field]: result.errors[field] }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) {
      return;
    }

    const result = validateCreateApiKeyForm(values);
    if (!result.valid) {
      setFieldErrors(result.errors);
      setDisallowedScopes(result.disallowedScopes);
      const firstKey = VALIDATION_FIELD_ORDER.find(
        (key) => result.errors[key] !== undefined,
      );
      if (firstKey) {
        document.getElementById(VALIDATION_ELEMENT_IDS[firstKey])?.focus();
      }
      return;
    }

    setFieldErrors({});
    setDisallowedScopes([]);
    onCreate(result.payload);
  };

  const errorKind = classifyApiKeysError(error);

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-3">
        <div>
          <label
            htmlFor="api-key-name"
            className="mb-1 block text-xs font-medium text-foreground"
          >
            {t("form.nameLabel")}
          </label>
          <Input
            id="api-key-name"
            name="name"
            value={values.name}
            onChange={(event) =>
              setValues((prev) => ({ ...prev, name: event.target.value }))
            }
            onBlur={() => handleFieldBlur("name")}
            placeholder={t("form.namePlaceholder")}
            autoComplete="off"
            maxLength={120}
            autoFocus
            required
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={
              fieldErrors.name ? "api-key-name-error" : undefined
            }
          />
          {fieldErrors.name ? (
            <p
              id="api-key-name-error"
              className="mt-1 text-xs text-destructive"
            >
              {resolveErrorText(fieldErrors.name)}
            </p>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="api-key-role"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t("form.roleLabel")}
            </label>
            <Select value={values.role} onValueChange={handleRoleChange}>
              <SelectTrigger id="api-key-role" className="w-full">
                <SelectValue>{t(`roles.${values.role}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((role) => (
                  <SelectItem key={role} value={role}>
                    {t(`roles.${role}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label
              htmlFor="api-key-expires-at"
              className="mb-1 block text-xs font-medium text-foreground"
            >
              {t("form.expiresAtLabel")}
            </label>
            <Input
              id="api-key-expires-at"
              name="expiresAt"
              type="datetime-local"
              autoComplete="off"
              value={values.expiresAtInput}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  expiresAtInput: event.target.value,
                }))
              }
              onBlur={() => handleFieldBlur("expiresAt")}
              aria-invalid={Boolean(fieldErrors.expiresAt)}
              aria-describedby={
                fieldErrors.expiresAt ? "api-key-expires-error" : undefined
              }
            />
            {fieldErrors.expiresAt ? (
              <p
                id="api-key-expires-error"
                className="mt-1 text-xs text-destructive"
              >
                {resolveErrorText(fieldErrors.expiresAt)}
              </p>
            ) : null}
          </div>
        </div>

        <fieldset className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend
              id="api-key-scopes-legend"
              tabIndex={-1}
              className="text-xs font-semibold text-foreground"
            >
              {t("form.scopesLabel")}
            </legend>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={handleApplyPreset}
            >
              {t("form.applyPreset")}
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            {t("form.scopesHint")}
          </p>

          <div className="grid gap-1.5 pt-1 sm:grid-cols-2">
            {PERMISSIONS.map((permission) => {
              const checked = values.scopes.includes(permission);
              const checkboxId = `api-key-scope-${permission.replace(":", "-")}`;

              return (
                <label
                  key={permission}
                  htmlFor={checkboxId}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 font-mono text-xs text-foreground select-none hover:bg-muted/50"
                >
                  <Checkbox
                    id={checkboxId}
                    checked={checked}
                    onCheckedChange={(nextChecked) =>
                      handleToggleScope(permission, Boolean(nextChecked))
                    }
                  />
                  <span translate="no">{permission}</span>
                </label>
              );
            })}
          </div>

          {fieldErrors.scopes ? (
            <p role="alert" className="pt-1 text-xs text-destructive">
              {resolveErrorText(fieldErrors.scopes)}
            </p>
          ) : null}
        </fieldset>
      </div>

      {error ? (
        <ProblemAlert
          error={error}
          title={
            errorKind === "machine_identity_forbidden"
              ? t("authNotice.title")
              : t("form.submitErrorTitle")
          }
          detailOverride={
            errorKind === "machine_identity_forbidden"
              ? t("authNotice.description")
              : undefined
          }
        />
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
          {isPending ? t("form.submitting") : t("form.submitButton")}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CreateApiKeyDialog({
  open,
  isPending,
  error,
  createdResult,
  onOpenChange,
  onCreate,
}: CreateApiKeyDialogProps) {
  const t = useTranslations("apiKeys");
  const [hasCopiedSecret, setHasCopiedSecret] = useState(false);
  const [confirmCloseWithoutCopy, setConfirmCloseWithoutCopy] = useState(false);

  const forceClose = () => {
    setHasCopiedSecret(false);
    setConfirmCloseWithoutCopy(false);
    onOpenChange(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (isPending) {
      return;
    }
    if (!nextOpen && createdResult && !hasCopiedSecret) {
      setConfirmCloseWithoutCopy(true);
      return;
    }
    setHasCopiedSecret(false);
    setConfirmCloseWithoutCopy(false);
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound aria-hidden="true" className="size-4 shrink-0" />
            <span>
              {createdResult ? t("reveal.title") : t("form.dialogTitle")}
            </span>
          </DialogTitle>
          <DialogDescription>
            {createdResult
              ? t("reveal.description")
              : t("form.dialogDescription")}
          </DialogDescription>
        </DialogHeader>

        {open ? (
          createdResult ? (
            <SecretRevealView
              key={createdResult.apiKey.id}
              createdResult={createdResult}
              confirmCloseWithoutCopy={confirmCloseWithoutCopy}
              onCopied={() => {
                setHasCopiedSecret(true);
                setConfirmCloseWithoutCopy(false);
              }}
              onDone={() => handleOpenChange(false)}
              onCancelDiscard={() => setConfirmCloseWithoutCopy(false)}
              onConfirmDiscard={forceClose}
            />
          ) : (
            <CreateApiKeyFormInner
              isPending={isPending}
              error={error}
              onClose={() => handleOpenChange(false)}
              onCreate={onCreate}
            />
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
