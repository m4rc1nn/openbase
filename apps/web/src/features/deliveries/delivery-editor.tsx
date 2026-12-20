"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { DeliveryDetail } from "@openbase/contracts";
import {
  AlertTriangle,
  ArrowLeft,
  Info,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  QueryLoadingCard,
  QueryNoticeCard,
} from "@/components/openbase/query-state-cards";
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
import { Input } from "@/components/ui/input";
import { isApiProblemError } from "@/lib/api/errors";
import { cn } from "@/lib/utils";
import {
  DeliveryItemsEditor,
  parseOptionalPriceInput,
  type DeliveryLineDraft,
} from "./delivery-items-editor";
import {
  useCreateDeliveryMutation,
  useDeleteDeliveryMutation,
  useDeliveryDetailQuery,
  useDeliveryPrefillQuery,
  useDeliverySuppliersQuery,
  useUpdateDeliveryMutation,
} from "./use-deliveries-queries";

function toLocalDateTimeInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function localDateTimeInputToIso(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString();
}

function detailToDraftLines(detail: DeliveryDetail): DeliveryLineDraft[] {
  return detail.items.map((item) => ({
    localKey: item.id,
    id: item.id,
    variantId: item.variantId,
    productId: item.productId,
    productName: item.productName,
    variantName: item.variantName,
    sku: item.sku,
    ean: item.ean,
    imageUrl: item.imageUrl,
    quantity: item.quantity,
    initialQuantity: item.quantity,
    consumedQuantity: item.consumedQuantity,
    remainingQuantity: item.remainingQuantity,
    currentOnHand: item.currentOnHand,
    expiresAt: item.expiresAt ?? "",
    unitPurchasePriceGross: item.unitPurchasePriceGross ?? "",
    currency: item.currency,
  }));
}

interface StockDeltaSummaryEntry {
  readonly variantId: string;
  readonly label: string;
  readonly sku: string;
  readonly delta: number;
  readonly isNewLine: boolean;
}

function computeStockDeltaSummary(
  original: DeliveryDetail,
  lines: readonly DeliveryLineDraft[],
): StockDeltaSummaryEntry[] {
  const byVariant = new Map<
    string,
    { label: string; sku: string; delta: number; isNewLine: boolean }
  >();
  const keptIds = new Set<string>();

  for (const line of lines) {
    const label =
      line.variantName && line.variantName !== line.productName
        ? `${line.productName} · ${line.variantName}`
        : line.productName;
    if (line.id) {
      keptIds.add(line.id);
      const originalItem = original.items.find((item) => item.id === line.id);
      const delta = originalItem ? line.quantity - originalItem.quantity : 0;
      if (delta !== 0) {
        const prev = byVariant.get(line.variantId);
        byVariant.set(line.variantId, {
          label,
          sku: line.sku,
          delta: (prev?.delta ?? 0) + delta,
          isNewLine: prev?.isNewLine ?? false,
        });
      }
    } else {
      const prev = byVariant.get(line.variantId);
      byVariant.set(line.variantId, {
        label,
        sku: line.sku,
        delta: (prev?.delta ?? 0) + line.quantity,
        isNewLine: true,
      });
    }
  }

  for (const originalItem of original.items) {
    if (!keptIds.has(originalItem.id)) {
      const label =
        originalItem.variantName &&
        originalItem.variantName !== originalItem.productName
          ? `${originalItem.productName} · ${originalItem.variantName}`
          : originalItem.productName;
      const prev = byVariant.get(originalItem.variantId);
      byVariant.set(originalItem.variantId, {
        label,
        sku: originalItem.sku,
        delta: (prev?.delta ?? 0) - originalItem.quantity,
        isNewLine: prev?.isNewLine ?? false,
      });
    }
  }

  return Array.from(byVariant.entries())
    .filter(([, entry]) => entry.delta !== 0)
    .map(([variantId, entry]) => ({ variantId, ...entry }));
}

export interface DeliveryEditorProps {
  readonly mode: "create" | "edit";
  readonly deliveryId?: string;
}

export function DeliveryEditor({ mode, deliveryId }: DeliveryEditorProps) {
  const { user } = useAuth();
  const t = useTranslations("deliveries");
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));

  if (user && !canWriteInventory) {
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

  if (mode === "edit" && deliveryId) {
    return <EditDeliveryLoader deliveryId={deliveryId} />;
  }

  return <CreateDeliveryBody />;
}

function CreateDeliveryBody() {
  const t = useTranslations("deliveries");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const productIdsParam = searchParams.get("productIds") ?? undefined;
  const variantIdsParam = searchParams.get("variantIds") ?? undefined;

  const suppliersQuery = useDeliverySuppliersQuery();
  const prefillQuery = useDeliveryPrefillQuery({
    productIds: productIdsParam,
    variantIds: variantIdsParam,
  });
  const createMutation = useCreateDeliveryMutation();

  const [supplierName, setSupplierName] = useState("");
  const [externalDocumentNumber, setExternalDocumentNumber] = useState("");
  const [receivedAtInput, setReceivedAtInput] = useState(() =>
    toLocalDateTimeInput(new Date().toISOString()),
  );
  const [notes, setNotes] = useState("");
  const [updateVariantPurchasePrices, setUpdateVariantPurchasePrices] =
    useState(true);
  const [draftLines, setDraftLines] = useState<
    readonly DeliveryLineDraft[] | null
  >(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string>(crypto.randomUUID());

  const prefilledLines = useMemo<readonly DeliveryLineDraft[]>(() => {
    const prefillRows = prefillQuery.data?.data ?? [];
    return prefillRows.map((variant) => ({
      localKey: `prefill:${variant.variantId}`,
      variantId: variant.variantId,
      productId: variant.productId,
      productName: variant.productName,
      variantName: variant.variantName,
      sku: variant.sku,
      ean: variant.ean,
      imageUrl: variant.imageUrl,
      quantity: 1,
      consumedQuantity: 0,
      remainingQuantity: 0,
      currentOnHand: variant.onHand,
      expiresAt: "",
      unitPurchasePriceGross: variant.purchasePriceGross ?? "",
      currency: variant.currency,
    }));
  }, [prefillQuery.data]);

  const lines = draftLines ?? prefilledLines;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    if (lines.length === 0) {
      setValidationError(t("validationNoItems"));
      return;
    }

    const items = [];
    for (const line of lines) {
      const parsedPrice = parseOptionalPriceInput(line.unitPurchasePriceGross);
      if (parsedPrice === "invalid") {
        setValidationError(t("validationInvalidPrice"));
        return;
      }
      items.push({
        variantId: line.variantId,
        quantity: line.quantity,
        expiresAt: line.expiresAt.trim() || null,
        unitPurchasePriceGross: parsedPrice,
        currency: line.currency,
      });
    }

    try {
      const created = await createMutation.mutateAsync({
        payload: {
          supplierName: supplierName.trim() || null,
          externalDocumentNumber: externalDocumentNumber.trim() || null,
          receivedAt: localDateTimeInputToIso(receivedAtInput),
          notes: notes.trim() || null,
          updateVariantPurchasePrices,
          items,
        },
        idempotencyKey: idempotencyKeyRef.current,
      });

      toast.success(
        t("createSuccessTitle", { number: created.number }),
        t("createSuccessDescription", {
          qty: created.totalQuantity,
          lines: created.itemsCount,
        }),
      );
      router.push(`/deliveries/${encodeURIComponent(created.id)}`);
    } catch {
      // Handled inline via ProblemAlert
    }
  };

  const suppliers = suppliersQuery.data?.data ?? [];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/deliveries"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            <span>{t("backToDeliveries")}</span>
          </Link>
          <PageHeader
            title={t("newDeliveryTitle")}
            description={t("newDeliveryDescription")}
          />
        </div>
        <Button type="submit" disabled={createMutation.isPending}>
          {createMutation.isPending ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <Save aria-hidden="true" className="size-4" />
          )}
          <span>
            {createMutation.isPending ? t("savingCreate") : t("saveCreate")}
          </span>
        </Button>
      </div>

      {validationError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {validationError}
        </div>
      ) : null}

      {createMutation.error ? (
        <ProblemAlert
          error={createMutation.error}
          showIcon
          title={t("saveErrorTitle")}
        />
      ) : null}

      {prefillQuery.error ? (
        <ProblemAlert
          error={prefillQuery.error}
          showIcon
          title={t("prefillErrorTitle")}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void prefillQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      ) : prefillQuery.isLoading ? (
        <QueryNoticeCard
          icon={<Loader2 aria-hidden="true" className="size-4 animate-spin" />}
          title={t("loadingPrefill")}
          description={t("itemsCardDescription")}
        />
      ) : prefillQuery.data &&
        prefillQuery.data.data.length === 0 &&
        (productIdsParam || variantIdsParam) ? (
        <QueryNoticeCard
          icon={<Info aria-hidden="true" className="size-4" />}
          title={t("prefillEmptyNotice")}
          description={t("itemsCardDescription")}
        />
      ) : null}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("detailsCardTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <label htmlFor="delivery-supplier" className="text-xs font-medium">
              {t("supplierLabel")}
            </label>
            <Input
              id="delivery-supplier"
              list="delivery-suppliers-list"
              value={supplierName}
              disabled={createMutation.isPending}
              onChange={(event) => setSupplierName(event.target.value)}
              placeholder={t("supplierPlaceholder")}
            />
            <datalist id="delivery-suppliers-list">
              {suppliers.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="delivery-doc-num" className="text-xs font-medium">
              {t("documentNumberLabel")}
            </label>
            <Input
              id="delivery-doc-num"
              value={externalDocumentNumber}
              disabled={createMutation.isPending}
              onChange={(event) =>
                setExternalDocumentNumber(event.target.value)
              }
              placeholder={t("documentNumberPlaceholder")}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="delivery-received" className="text-xs font-medium">
              {t("receivedAtLabel")}
            </label>
            <Input
              id="delivery-received"
              type="datetime-local"
              value={receivedAtInput}
              disabled={createMutation.isPending}
              onChange={(event) => setReceivedAtInput(event.target.value)}
            />
          </div>

          <div className="space-y-1.5 md:col-span-3">
            <label htmlFor="delivery-notes" className="text-xs font-medium">
              {t("notesLabel")}
            </label>
            <Input
              id="delivery-notes"
              value={notes}
              disabled={createMutation.isPending}
              onChange={(event) => setNotes(event.target.value)}
              placeholder={t("notesPlaceholder")}
            />
          </div>

          <div className="md:col-span-3">
            <label className="flex cursor-pointer items-start gap-2.5 text-sm">
              <Checkbox
                checked={updateVariantPurchasePrices}
                disabled={createMutation.isPending}
                onCheckedChange={(checked) =>
                  setUpdateVariantPurchasePrices(checked === true)
                }
                className="mt-0.5"
              />
              <span className="space-y-0.5">
                <span className="block font-medium text-foreground">
                  {t("updatePricesLabel")}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t("updatePricesHint")}
                </span>
              </span>
            </label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("itemsCardTitle")}</CardTitle>
          <CardDescription>{t("itemsCardDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <DeliveryItemsEditor
            value={lines}
            onChange={setDraftLines}
            disabled={createMutation.isPending}
          />
        </CardContent>
      </Card>
    </form>
  );
}

function EditDeliveryLoader({ deliveryId }: { readonly deliveryId: string }) {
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
      key={`${detailQuery.data.id}:${detailQuery.data.updatedAt}`}
      delivery={detailQuery.data}
      onReload={() => void detailQuery.refetch()}
    />
  );
}

function EditDeliveryBody({
  delivery,
  onReload,
}: {
  readonly delivery: DeliveryDetail;
  readonly onReload: () => void;
}) {
  const t = useTranslations("deliveries");
  const toast = useToast();
  const router = useRouter();

  const suppliersQuery = useDeliverySuppliersQuery();
  const updateMutation = useUpdateDeliveryMutation(delivery.id);
  const deleteMutation = useDeleteDeliveryMutation();

  const [supplierName, setSupplierName] = useState(delivery.supplierName ?? "");
  const [externalDocumentNumber, setExternalDocumentNumber] = useState(
    delivery.externalDocumentNumber ?? "",
  );
  const [receivedAtInput, setReceivedAtInput] = useState(() =>
    toLocalDateTimeInput(delivery.receivedAt),
  );
  const [notes, setNotes] = useState(delivery.notes ?? "");
  const [updateVariantPurchasePrices, setUpdateVariantPurchasePrices] =
    useState(false);
  const [lines, setLines] = useState<readonly DeliveryLineDraft[]>(() =>
    detailToDraftLines(delivery),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const deltaSummary = useMemo(
    () => computeStockDeltaSummary(delivery, lines),
    [delivery, lines],
  );

  const isConflict =
    updateMutation.error !== null &&
    isApiProblemError(updateMutation.error) &&
    updateMutation.error.status === 409;

  const isDirty = useMemo(() => {
    if (supplierName.trim() !== (delivery.supplierName ?? "")) return true;
    if (
      externalDocumentNumber.trim() !== (delivery.externalDocumentNumber ?? "")
    )
      return true;
    if (receivedAtInput !== toLocalDateTimeInput(delivery.receivedAt))
      return true;
    if (notes.trim() !== (delivery.notes ?? "")) return true;
    if (updateVariantPurchasePrices) return true;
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
    lines,
    notes,
    receivedAtInput,
    supplierName,
    updateVariantPurchasePrices,
  ]);

  const canDelete = delivery.consumedQuantity === 0;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    if (lines.length === 0) {
      setValidationError(t("validationNoItems"));
      return;
    }

    const items = [];
    for (const line of lines) {
      const parsedPrice = parseOptionalPriceInput(line.unitPurchasePriceGross);
      if (parsedPrice === "invalid") {
        setValidationError(t("validationInvalidPrice"));
        return;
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

    try {
      const receivedAtChanged =
        receivedAtInput !== toLocalDateTimeInput(delivery.receivedAt);
      const nextReceivedAt = receivedAtChanged
        ? localDateTimeInputToIso(receivedAtInput)
        : undefined;
      const updated = await updateMutation.mutateAsync({
        expectedUpdatedAt: delivery.updatedAt,
        supplierName: supplierName.trim() || null,
        externalDocumentNumber: externalDocumentNumber.trim() || null,
        ...(nextReceivedAt !== undefined ? { receivedAt: nextReceivedAt } : {}),
        notes: notes.trim() || null,
        updateVariantPurchasePrices,
        items,
      });

      toast.success(
        t("updateSuccessTitle", { number: updated.number }),
        t("updateSuccessDescription"),
      );
    } catch {
      // Handled inline via ProblemAlert
    }
  };

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync(delivery.id);
      toast.success(
        t("deleteSuccessTitle"),
        t("deleteSuccessDescription", { number: delivery.number }),
      );
      router.push("/deliveries");
    } catch {
      // Handled inside dialog
    }
  };

  const suppliers = suppliersQuery.data?.data ?? [];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/deliveries"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            <span>{t("backToDeliveries")}</span>
          </Link>
          <PageHeader
            title={t("editDeliveryTitle", { number: delivery.number })}
            description={t("editDeliveryDescription")}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canDelete}
            title={!canDelete ? t("deleteDisabledConsumed") : undefined}
            onClick={() => {
              deleteMutation.reset();
              setConfirmDeleteOpen(true);
            }}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            <span>{t("deleteDelivery")}</span>
          </Button>
          <Button type="submit" disabled={!isDirty || updateMutation.isPending}>
            {updateMutation.isPending ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <Save aria-hidden="true" className="size-4" />
            )}
            <span>
              {updateMutation.isPending ? t("savingEdit") : t("saveEdit")}
            </span>
          </Button>
        </div>
      </div>

      {isDirty ? (
        <div className="text-xs text-muted-foreground">
          {t("unsavedChangesHint")}
        </div>
      ) : null}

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
      ) : updateMutation.error ? (
        <ProblemAlert
          error={updateMutation.error}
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

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("detailsCardTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <label htmlFor="delivery-supplier" className="text-xs font-medium">
              {t("supplierLabel")}
            </label>
            <Input
              id="delivery-supplier"
              list="delivery-suppliers-list"
              value={supplierName}
              disabled={updateMutation.isPending}
              onChange={(event) => setSupplierName(event.target.value)}
              placeholder={t("supplierPlaceholder")}
            />
            <datalist id="delivery-suppliers-list">
              {suppliers.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="delivery-doc-num" className="text-xs font-medium">
              {t("documentNumberLabel")}
            </label>
            <Input
              id="delivery-doc-num"
              value={externalDocumentNumber}
              disabled={updateMutation.isPending}
              onChange={(event) =>
                setExternalDocumentNumber(event.target.value)
              }
              placeholder={t("documentNumberPlaceholder")}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="delivery-received" className="text-xs font-medium">
              {t("receivedAtLabel")}
            </label>
            <Input
              id="delivery-received"
              type="datetime-local"
              value={receivedAtInput}
              disabled={updateMutation.isPending}
              onChange={(event) => setReceivedAtInput(event.target.value)}
            />
          </div>

          <div className="space-y-1.5 md:col-span-3">
            <label htmlFor="delivery-notes" className="text-xs font-medium">
              {t("notesLabel")}
            </label>
            <Input
              id="delivery-notes"
              value={notes}
              disabled={updateMutation.isPending}
              onChange={(event) => setNotes(event.target.value)}
              placeholder={t("notesPlaceholder")}
            />
          </div>

          <div className="md:col-span-3">
            <label className="flex cursor-pointer items-start gap-2.5 text-sm">
              <Checkbox
                checked={updateVariantPurchasePrices}
                disabled={updateMutation.isPending}
                onCheckedChange={(checked) =>
                  setUpdateVariantPurchasePrices(checked === true)
                }
                className="mt-0.5"
              />
              <span className="space-y-0.5">
                <span className="block font-medium text-foreground">
                  {t("updatePricesLabel")}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t("updatePricesHint")}
                </span>
              </span>
            </label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("itemsCardTitle")}</CardTitle>
          <CardDescription>{t("itemsCardDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <DeliveryItemsEditor
            value={lines}
            onChange={setLines}
            isEditMode
            disabled={updateMutation.isPending}
          />
        </CardContent>
      </Card>

      <ConfirmActionDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={t("deleteConfirmTitle", { number: delivery.number })}
        description={t("deleteConfirmDescription", {
          qty: delivery.totalQuantity,
        })}
        confirmLabel={t("deleteConfirmButton")}
        pendingLabel={t("deletingButton")}
        errorTitle={t("deleteErrorTitle")}
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => void handleDelete()}
      />
    </form>
  );
}
