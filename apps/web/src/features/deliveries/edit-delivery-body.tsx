"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DeliveryStatus, type DeliveryDetail } from "@openbase/contracts";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  QueryLoadingCard,
  QueryNoticeCard,
} from "@/components/openbase/query-state-cards";
import {
  StatusBadge,
  mapDeliveryStatusTone,
} from "@/components/openbase/status-badge";
import { StickyActionBar } from "@/components/openbase/sticky-action-bar";
import { useToast } from "@/components/openbase/toast-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { isApiProblemError } from "@/lib/api/errors";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import {
  computeStockDeltaSummary,
  detailToDraftLines,
  hasShortReceivedItems,
  localDateTimeInputToIso,
  toLocalDateTimeInput,
} from "./delivery-editor-helpers";
import {
  DeliveryItemsEditor,
  computeDeliveryDraftTotal,
  parseOptionalPriceInput,
  type DeliveryLineDraft,
} from "./delivery-items-editor";
import {
  useDeleteDeliveryMutation,
  useDeliveryDetailQuery,
  useDeliverySuppliersQuery,
  useReceiveDeliveryMutation,
  useUpdateDeliveryMutation,
} from "./use-deliveries-queries";

export function EditDeliveryLoader({
  deliveryId,
  canWriteInventory,
  canReceiveDeliveries,
}: {
  readonly deliveryId: string;
  readonly canWriteInventory: boolean;
  readonly canReceiveDeliveries: boolean;
}) {
  const t = useTranslations("deliveries");
  const tCommon = useTranslations("common");
  const detailQuery = useDeliveryDetailQuery(deliveryId);

  if (detailQuery.isPending) {
    return <QueryLoadingCard loadingLabel={t("pageTitle")} rows={5} />;
  }

  if (detailQuery.error || !detailQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          href="/deliveries"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          <span>{t("backToDeliveries")}</span>
        </Link>
        <ProblemAlert
          error={detailQuery.error ?? new Error(t("notFoundTitle"))}
          showIcon
          title={t("notFoundTitle")}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void detailQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <EditDeliveryBody
      key={`${detailQuery.data.id}:${detailQuery.data.updatedAt}:${detailQuery.data.status}`}
      delivery={detailQuery.data}
      canWriteInventory={canWriteInventory}
      canReceiveDeliveries={canReceiveDeliveries}
      onReload={() => void detailQuery.refetch()}
    />
  );
}

function EditDeliveryBody({
  delivery,
  canWriteInventory,
  canReceiveDeliveries,
  onReload,
}: {
  readonly delivery: DeliveryDetail;
  readonly canWriteInventory: boolean;
  readonly canReceiveDeliveries: boolean;
  readonly onReload: () => void;
}) {
  const t = useTranslations("deliveries");
  const locale = useLocale();
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const isDraft = delivery.status === DeliveryStatus.DRAFT;
  const isReceiveMode = isDraft && searchParams.get("mode") === "receive";

  const suppliersQuery = useDeliverySuppliersQuery();
  const updateMutation = useUpdateDeliveryMutation(delivery.id);
  const receiveMutation = useReceiveDeliveryMutation(delivery.id);
  const deleteMutation = useDeleteDeliveryMutation();

  const [supplierName, setSupplierName] = useState(delivery.supplierName ?? "");
  const [externalDocumentNumber, setExternalDocumentNumber] = useState(
    delivery.externalDocumentNumber ?? "",
  );
  const [plannedDateInput, setPlannedDateInput] = useState(() =>
    toLocalDateTimeInput(delivery.plannedAt),
  );
  const [receivedDateInput, setReceivedDateInput] = useState(() =>
    isDraft
      ? toLocalDateTimeInput(new Date().toISOString())
      : toLocalDateTimeInput(delivery.receivedAt),
  );
  const [notes, setNotes] = useState(delivery.notes ?? "");
  const [updateVariantPurchasePrices, setUpdateVariantPurchasePrices] =
    useState(isDraft);
  const [splitRemainingToDraft, setSplitRemainingToDraft] = useState(true);
  const [lines, setLines] = useState<readonly DeliveryLineDraft[]>(() =>
    detailToDraftLines(delivery),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const receiveIdempotencyKeyRef = useRef<string>(crypto.randomUUID());

  const deltaSummary = useMemo(
    () => (isDraft ? [] : computeStockDeltaSummary(delivery, lines)),
    [delivery, isDraft, lines],
  );
  const hasShortReceived = useMemo(
    () => (isDraft ? hasShortReceivedItems(delivery, lines) : false),
    [delivery, isDraft, lines],
  );

  const activeError = receiveMutation.error ?? updateMutation.error;
  const isConflict =
    activeError !== null &&
    isApiProblemError(activeError) &&
    activeError.status === 409;
  const isBusy = updateMutation.isPending || receiveMutation.isPending;

  const isDirty = useMemo(() => {
    if (supplierName.trim() !== (delivery.supplierName ?? "")) return true;
    if (
      externalDocumentNumber.trim() !== (delivery.externalDocumentNumber ?? "")
    )
      return true;
    if (isDraft) {
      if (plannedDateInput !== toLocalDateTimeInput(delivery.plannedAt)) {
        return true;
      }
    } else if (
      receivedDateInput !== toLocalDateTimeInput(delivery.receivedAt)
    ) {
      return true;
    }
    if (notes.trim() !== (delivery.notes ?? "")) return true;
    if (!isDraft && updateVariantPurchasePrices) return true;
    if (lines.length !== delivery.items.length) return true;
    for (let i = 0; i < lines.length; i += 1) {
      const draft = lines[i];
      const orig = delivery.items[i];
      if (!draft || !orig) return true;
      if (draft.id !== orig.id) return true;
      if (draft.quantity !== orig.quantity) return true;
      if (draft.expiresAt !== (orig.expiresAt ?? "")) return true;
      if (
        draft.unitPurchasePriceGross.trim() !==
        (orig.unitPurchasePriceGross ?? "")
      )
        return true;
    }
    return false;
  }, [
    delivery,
    externalDocumentNumber,
    isDraft,
    lines,
    notes,
    plannedDateInput,
    receivedDateInput,
    supplierName,
    updateVariantPurchasePrices,
  ]);

  const totalUnits = useMemo(
    () => lines.reduce((sum, line) => sum + line.quantity, 0),
    [lines],
  );
  const draftTotal = useMemo(() => computeDeliveryDraftTotal(lines), [lines]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const canDelete =
    canWriteInventory && (isDraft || delivery.consumedQuantity === 0);

  const buildNormalizedItems = () => {
    if (lines.length === 0) {
      setValidationError(t("validationNoItems"));
      return null;
    }
    const items = [];
    for (const line of lines) {
      const parsedPrice = parseOptionalPriceInput(line.unitPurchasePriceGross);
      if (parsedPrice === "invalid") {
        setValidationError(t("validationInvalidPrice"));
        return null;
      }
      items.push({
        ...(line.id ? { id: line.id } : {}),
        variantId: line.variantId,
        quantity: line.quantity,
        expiresAt: line.expiresAt.trim() || null,
        unitPurchasePriceGross: parsedPrice,
        currency: line.currency,
      });
    }
    return items;
  };

  const handleSave = async () => {
    setValidationError(null);
    const items = buildNormalizedItems();
    if (!items) return;

    try {
      const plannedAtIso = localDateTimeInputToIso(plannedDateInput);
      const receivedAtIso = localDateTimeInputToIso(receivedDateInput);
      const updated = await updateMutation.mutateAsync({
        expectedUpdatedAt: delivery.updatedAt,
        supplierName: supplierName.trim() || null,
        externalDocumentNumber: externalDocumentNumber.trim() || null,
        ...(isDraft
          ? plannedDateInput !== toLocalDateTimeInput(delivery.plannedAt)
            ? { plannedAt: plannedAtIso ?? null }
            : {}
          : receivedDateInput !== toLocalDateTimeInput(delivery.receivedAt) &&
              receivedAtIso
            ? { receivedAt: receivedAtIso }
            : {}),
        notes: notes.trim() || null,
        updateVariantPurchasePrices,
        items,
      });

      toast.success(
        t("updateSuccessTitle", { number: updated.number }),
        isDraft
          ? t("updateDraftSuccessDescription")
          : t("updateSuccessDescription"),
      );
    } catch {
      // Handled inline via ProblemAlert
    }
  };

  const handleReceive = async () => {
    setValidationError(null);
    const items = buildNormalizedItems();
    if (!items) return;

    try {
      const receivedAtIso = localDateTimeInputToIso(receivedDateInput);
      const received = await receiveMutation.mutateAsync({
        payload: {
          expectedUpdatedAt: delivery.updatedAt,
          supplierName: supplierName.trim() || null,
          externalDocumentNumber: externalDocumentNumber.trim() || null,
          ...(receivedAtIso ? { receivedAt: receivedAtIso } : {}),
          notes: notes.trim() || null,
          updateVariantPurchasePrices,
          splitRemainingToDraft: hasShortReceived && splitRemainingToDraft,
          items,
        },
        idempotencyKey: receiveIdempotencyKeyRef.current,
      });

      toast.success(
        t("receiveSuccessTitle", { number: received.number }),
        t("receiveSuccessDescription", {
          qty: received.totalQuantity,
          lines: received.itemsCount,
        }),
      );
      router.replace(`/deliveries/${encodeURIComponent(received.id)}`);
    } catch {
      // Handled inline via ProblemAlert
    }
  };

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync(delivery.id);
      toast.success(
        t("deleteSuccessTitle"),
        isDraft
          ? t("deleteDraftSuccessDescription", { number: delivery.number })
          : t("deleteSuccessDescription", { number: delivery.number }),
      );
      router.push("/deliveries");
    } catch {
      // Handled inside dialog
    }
  };

  const suppliers = suppliersQuery.data?.data ?? [];

  if (!isDraft && !canWriteInventory) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageDescription")} />
        <QueryNoticeCard
          icon={<ShieldAlert aria-hidden="true" className="size-4" />}
          title={t("noAccessTitle")}
          description={t("noAccessDescription")}
        />
      </div>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        // Prevent implicit Enter in row inputs from posting live stock receipts.
        event.preventDefault();
      }}
      className="space-y-4"
    >
      <PageHeader
        title={
          isDraft
            ? isReceiveMode
              ? t("receiveDraftTitle", { number: delivery.number })
              : t("editDraftTitle", { number: delivery.number })
            : t("editDeliveryTitle", { number: delivery.number })
        }
        description={
          isDraft
            ? isReceiveMode
              ? t("receiveDraftDescription")
              : t("editDraftDescription")
            : t("editDeliveryDescription")
        }
        hideDescriptionOnMobile
        backHref="/deliveries"
        backLabel={t("backToDeliveries")}
        actions={
          <>
            <StatusBadge
              label={isDraft ? t("status.DRAFT") : t("status.RECEIVED")}
              tone={mapDeliveryStatusTone(
                isDraft ? DeliveryStatus.DRAFT : DeliveryStatus.RECEIVED,
              )}
            />
            {canWriteInventory ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={t("columns.actions")}
                    />
                  }
                >
                  <MoreHorizontal aria-hidden="true" className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44">
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!canDelete || isBusy}
                    title={!canDelete ? t("deleteDisabledConsumed") : undefined}
                    onClick={() => {
                      deleteMutation.reset();
                      setConfirmDeleteOpen(true);
                    }}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                    <span>
                      {isDraft ? t("deleteDraft") : t("deleteDelivery")}
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />

      {validationError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {validationError}
        </div>
      ) : null}

      {isConflict ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <div>
              <p className="font-medium text-foreground">
                {t("conflictTitle")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("conflictDescription")}
              </p>
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={onReload}>
            <RefreshCw aria-hidden="true" className="size-3.5" />
            <span>{t("reloadButton")}</span>
          </Button>
        </div>
      ) : activeError ? (
        <ProblemAlert
          error={activeError}
          operationKind={isDraft ? "dispatch" : "write"}
          showIcon
          title={t("saveErrorTitle")}
        />
      ) : null}

      {deltaSummary.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-blue-500/35 bg-blue-500/5 p-3 text-sm">
          <div>
            <p className="font-medium text-foreground">
              {t("deltaPreview.title")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("deltaPreview.description")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {deltaSummary.map((entry) => (
              <Badge
                key={entry.variantId}
                variant="outline"
                className={cn(
                  "gap-1.5 px-2 py-0.5 text-xs tabular-nums",
                  entry.delta > 0
                    ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                    : "border-amber-500/40 text-amber-700 dark:text-amber-300",
                )}
              >
                <span className="max-w-44 truncate">{entry.label}</span>
                <span className="font-mono font-semibold">
                  {entry.delta > 0 ? `+${entry.delta}` : entry.delta}
                </span>
              </Badge>
            ))}
          </div>
        </div>
      ) : null}

      {isDraft && hasShortReceived ? (
        <div className="rounded-lg border border-blue-500/35 bg-blue-500/5 p-3">
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <Checkbox
              checked={splitRemainingToDraft}
              disabled={isBusy}
              onCheckedChange={(checked) =>
                setSplitRemainingToDraft(checked === true)
              }
              className="mt-0.5"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-foreground">
                {t("splitRemainingLabel")}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t("splitRemainingHint")}
              </span>
            </span>
          </label>
        </div>
      ) : null}

      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-1">
              <label
                htmlFor="delivery-supplier"
                className="text-xs font-medium"
              >
                {t("supplierLabel")}
              </label>
              <Input
                id="delivery-supplier"
                list="delivery-suppliers-list"
                value={supplierName}
                disabled={isBusy}
                onChange={(event) => setSupplierName(event.target.value)}
                placeholder={t("supplierPlaceholder")}
              />
              <datalist id="delivery-suppliers-list">
                {suppliers.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>

            <div className="space-y-1">
              <label htmlFor="delivery-doc-num" className="text-xs font-medium">
                {t("documentNumberLabel")}
              </label>
              <Input
                id="delivery-doc-num"
                value={externalDocumentNumber}
                disabled={isBusy}
                onChange={(event) =>
                  setExternalDocumentNumber(event.target.value)
                }
                placeholder={t("documentNumberPlaceholder")}
              />
            </div>

            <div className="min-w-0 space-y-1">
              <label htmlFor="delivery-date" className="text-xs font-medium">
                {isDraft && !isReceiveMode
                  ? t("plannedAtLabel")
                  : t("receivedAtLabel")}
              </label>
              <Input
                id="delivery-date"
                type="datetime-local"
                value={
                  isDraft && !isReceiveMode
                    ? plannedDateInput
                    : receivedDateInput
                }
                disabled={isBusy}
                onChange={(event) => {
                  if (isDraft && !isReceiveMode) {
                    setPlannedDateInput(event.target.value);
                  } else {
                    setReceivedDateInput(event.target.value);
                  }
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="delivery-notes" className="text-xs font-medium">
                {t("notesLabel")}
              </label>
              <Input
                id="delivery-notes"
                value={notes}
                disabled={isBusy}
                onChange={(event) => setNotes(event.target.value)}
                placeholder={t("notesPlaceholder")}
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Checkbox
              checked={updateVariantPurchasePrices}
              disabled={isBusy}
              onCheckedChange={(checked) =>
                setUpdateVariantPurchasePrices(checked === true)
              }
            />
            <span>{t("updatePricesLabel")}</span>
          </label>
        </CardContent>
      </Card>

      <Card className="gap-0 pb-0">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("itemsCardTitle")}</CardTitle>
          <CardDescription>{t("itemsCardDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <DeliveryItemsEditor
            value={lines}
            onChange={setLines}
            isEditMode={!isDraft}
            isReceiveMode={isDraft}
            disabled={isBusy}
            hideFooterSummary
          />
        </CardContent>
      </Card>

      <StickyActionBar
        ariaLabel={t("itemsCardTitle")}
        summary={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-medium tabular-nums">
            <span className="text-muted-foreground">
              {t("summary.lines", { count: lines.length })}
            </span>
            <span className="text-foreground">
              {t("summary.totalUnits", { count: totalUnits })}
            </span>
            {draftTotal ? (
              <span className="text-sm font-semibold text-foreground">
                {t("summary.totalCost", {
                  amount: formatMoney(
                    draftTotal.total,
                    draftTotal.currency,
                    locale,
                  ),
                })}
              </span>
            ) : null}
          </div>
        }
        statusNotice={
          validationError ? (
            <span className="text-xs font-medium text-destructive">
              {validationError}
            </span>
          ) : isDirty ? (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
              {t("unsavedChangesHint")}
            </span>
          ) : null
        }
        secondaryActions={
          isDraft && canWriteInventory ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!isDirty || isBusy}
              onClick={() => void handleSave()}
            >
              {updateMutation.isPending ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-3.5" />
              )}
              <span>
                {updateMutation.isPending
                  ? t("savingDraft")
                  : t("saveDraftEdit")}
              </span>
            </Button>
          ) : null
        }
        primaryActions={
          isDraft ? (
            canReceiveDeliveries ? (
              <Button
                type="button"
                size="sm"
                disabled={isBusy}
                onClick={() => void handleReceive()}
              >
                {receiveMutation.isPending ? (
                  <Loader2
                    aria-hidden="true"
                    className="size-3.5 animate-spin"
                  />
                ) : (
                  <CheckCircle2 aria-hidden="true" className="size-3.5" />
                )}
                <span>
                  {receiveMutation.isPending
                    ? t("receivingIntoStorage")
                    : t("receiveIntoStorage")}
                </span>
              </Button>
            ) : null
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!isDirty || isBusy}
              onClick={() => void handleSave()}
            >
              {updateMutation.isPending ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-3.5" />
              )}
              <span>
                {updateMutation.isPending ? t("savingEdit") : t("saveEdit")}
              </span>
            </Button>
          )
        }
      />

      <ConfirmActionDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={t("deleteConfirmTitle", { number: delivery.number })}
        description={
          isDraft
            ? t("deleteDraftConfirmDescription")
            : t("deleteConfirmDescription", { qty: delivery.totalQuantity })
        }
        confirmLabel={isDraft ? t("deleteDraft") : t("deleteConfirmButton")}
        pendingLabel={t("deletingButton")}
        errorTitle={t("deleteErrorTitle")}
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => void handleDelete()}
      />
    </form>
  );
}
