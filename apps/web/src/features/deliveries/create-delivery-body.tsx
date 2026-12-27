"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DeliveryStatus } from "@openbase/contracts";
import {
  CheckCircle2,
  ClipboardList,
  Info,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { QueryNoticeCard } from "@/components/openbase/query-state-cards";
import { useToast } from "@/components/openbase/toast-provider";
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
import {
  localDateTimeInputToIso,
  toLocalDateTimeInput,
} from "./delivery-editor-helpers";
import {
  DeliveryItemsEditor,
  parseOptionalPriceInput,
  type DeliveryLineDraft,
} from "./delivery-items-editor";
import {
  useCreateDeliveryMutation,
  useDeliveryPrefillQuery,
  useDeliverySuppliersQuery,
} from "./use-deliveries-queries";

export function CreateDeliveryBody() {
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
  const [dateInput, setDateInput] = useState(() =>
    toLocalDateTimeInput(new Date().toISOString()),
  );
  const [notes, setNotes] = useState("");
  const [updateVariantPurchasePrices, setUpdateVariantPurchasePrices] =
    useState(true);
  const [draftLines, setDraftLines] = useState<
    readonly DeliveryLineDraft[] | null
  >(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<DeliveryStatus | null>(
    null,
  );
  const idempotencyKeyRef = useRef<{
    draft: string;
    receive: string;
  }>({
    draft: crypto.randomUUID(),
    receive: crypto.randomUUID(),
  });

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

  const submitDelivery = async (status: DeliveryStatus) => {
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

    const dateIso = localDateTimeInputToIso(dateInput);
    const isDraft = status === DeliveryStatus.DRAFT;
    setPendingAction(status);

    try {
      const created = await createMutation.mutateAsync({
        payload: {
          status,
          supplierName: supplierName.trim() || null,
          externalDocumentNumber: externalDocumentNumber.trim() || null,
          ...(isDraft
            ? { plannedAt: dateIso ?? null }
            : { receivedAt: dateIso }),
          notes: notes.trim() || null,
          updateVariantPurchasePrices,
          items,
        },
        idempotencyKey: isDraft
          ? idempotencyKeyRef.current.draft
          : idempotencyKeyRef.current.receive,
      });

      if (isDraft) {
        toast.success(
          t("createDraftSuccessTitle", { number: created.number }),
          t("createDraftSuccessDescription", {
            qty: created.totalQuantity,
            lines: created.itemsCount,
          }),
        );
      } else {
        toast.success(
          t("createSuccessTitle", { number: created.number }),
          t("createSuccessDescription", {
            qty: created.totalQuantity,
            lines: created.itemsCount,
          }),
        );
      }
      router.push(`/deliveries/${encodeURIComponent(created.id)}`);
    } catch {
      // Handled inline via ProblemAlert
    } finally {
      setPendingAction(null);
    }
  };

  const suppliers = suppliersQuery.data?.data ?? [];

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submitDelivery(DeliveryStatus.RECEIVED);
      }}
      className="space-y-4"
    >
      <PageHeader
        title={t("newDeliveryTitle")}
        description={t("newDeliveryDescription")}
        backHref="/deliveries"
        backLabel={t("backToDeliveries")}
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={createMutation.isPending}
              onClick={() => void submitDelivery(DeliveryStatus.DRAFT)}
            >
              {createMutation.isPending &&
              pendingAction === DeliveryStatus.DRAFT ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <ClipboardList aria-hidden="true" className="size-3.5" />
              )}
              <span>
                {createMutation.isPending &&
                pendingAction === DeliveryStatus.DRAFT
                  ? t("savingDraft")
                  : t("saveDraft")}
              </span>
            </Button>
            <Button type="submit" size="sm" disabled={createMutation.isPending}>
              {createMutation.isPending &&
              pendingAction === DeliveryStatus.RECEIVED ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <CheckCircle2 aria-hidden="true" className="size-3.5" />
              )}
              <span>
                {createMutation.isPending &&
                pendingAction === DeliveryStatus.RECEIVED
                  ? t("savingCreate")
                  : t("saveCreate")}
              </span>
            </Button>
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

      {createMutation.error ? (
        <ProblemAlert
          error={createMutation.error}
          operationKind="dispatch"
          showIcon
          title={t("saveErrorTitle")}
        />
      ) : null}

      {prefillQuery.error ? (
        <ProblemAlert
          error={prefillQuery.error}
          operationKind="read"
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
        <CardContent className="space-y-3 pt-5">
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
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

            <div className="space-y-1">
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

            <div className="min-w-0 space-y-1">
              <label htmlFor="delivery-date" className="text-xs font-medium">
                {t("deliveryDateLabel")}
              </label>
              <Input
                id="delivery-date"
                type="datetime-local"
                value={dateInput}
                disabled={createMutation.isPending}
                onChange={(event) => setDateInput(event.target.value)}
                aria-describedby="delivery-date-hint"
              />
              <p
                id="delivery-date-hint"
                className="text-[11px] text-muted-foreground"
              >
                {t("deliveryDateHint")}
              </p>
            </div>

            <div className="space-y-1">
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
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Checkbox
              checked={updateVariantPurchasePrices}
              disabled={createMutation.isPending}
              onCheckedChange={(checked) =>
                setUpdateVariantPurchasePrices(checked === true)
              }
            />
            <span>{t("updatePricesLabel")}</span>
          </label>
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
