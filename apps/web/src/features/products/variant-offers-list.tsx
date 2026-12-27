"use client";

import { useState } from "react";
import { toSafeExternalUrl } from "@/lib/safe-url";
import {
  computeOfferSyncStatus,
  OfferSyncStatus,
  ProductVariantKind,
  type ProductListing,
  type ProductVariant,
} from "@openbase/contracts";
import {
  ArrowDownToLine,
  ExternalLink,
  Power,
  RefreshCw,
  SlidersHorizontal,
  Unlink,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { DataTableRowActions } from "@/components/data-table";
import { useFeatureFlags } from "@/components/layout/auth-context";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import {
  StatusBadge,
  mapOfferSyncStatusTone,
} from "@/components/openbase/status-badge";
import { useToast } from "@/components/openbase/toast-provider";
import { Badge } from "@/components/ui/badge";
import {
  useAdjustStockMutation,
  useInfiniteInventoryLevels,
} from "./use-inventory-queries";
import { TechnicalDetailsDisclosure } from "@/components/openbase/problem-alert";
import {
  isSafeDomainDetail,
  sanitizeDiagnosticText,
} from "@/lib/api/human-errors";
import { useHumanError } from "@/lib/api/use-human-error";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import {
  useDeleteListingMutation,
  useTriggerInventorySyncMutation,
  useUpdateListingMutation,
} from "./use-products-queries";
import { ListingStockCapDialog } from "@/components/catalog/listing-stock-cap-dialog";
import { cn } from "@/lib/utils";

function resolveOfferPublicationStatusKey(status: string) {
  switch (status.trim().toUpperCase()) {
    case "ACTIVE":
      return "offerPicker.publicationStatus.ACTIVE" as const;
    case "ENDED":
      return "offerPicker.publicationStatus.ENDED" as const;
    case "ACTIVATING":
      return "offerPicker.publicationStatus.ACTIVATING" as const;
    case "DRAFT":
      return "offerPicker.publicationStatus.DRAFT" as const;
    case "ARCHIVED":
      return "offerPicker.publicationStatus.ARCHIVED" as const;
    case "INACTIVE":
      return "offerPicker.publicationStatus.INACTIVE" as const;
    default:
      return null;
  }
}

export interface VariantOffersListProps {
  readonly productId: string;
  readonly variant: ProductVariant;
  readonly listings: readonly ProductListing[];
  readonly isLoading?: boolean;
  readonly emptyLabel?: string;
}

export function VariantOffersList({
  productId,
  variant,
  listings,
  isLoading = false,
  emptyLabel,
}: VariantOffersListProps) {
  const t = useTranslations("products.detail");
  const tProducts = useTranslations("products");
  const tTable = useTranslations("dataTable");
  const { presentError } = useHumanError();
  const locale = useLocale();
  const toast = useToast();
  const { offerMaxStock: offerMaxStockEnabled } = useFeatureFlags();

  const deleteListingMutation = useDeleteListingMutation(productId);
  const syncMutation = useTriggerInventorySyncMutation();
  const updateListingMutation = useUpdateListingMutation(productId);
  const adjustStockMutation = useAdjustStockMutation();

  const [pendingUnlink, setPendingUnlink] = useState<ProductListing | null>(
    null,
  );
  const [editingStockCapListing, setEditingStockCapListing] =
    useState<ProductListing | null>(null);
  const [pendingPullListing, setPendingPullListing] = useState<{
    readonly externalOfferId: string;
    readonly offerStock: number;
    readonly maxPublishedStock: number | null;
    readonly idempotencyKey: string;
  } | null>(null);

  const pullLevelQuery = useInfiniteInventoryLevels({
    variantId: pendingPullListing ? variant.id : undefined,
    limit: 1,
  });
  const pendingPullLevel = pullLevelQuery.data?.pages[0]?.data[0];

  if (isLoading) {
    return <QueryLoadingCard loadingLabel={t("listings")} rows={2} />;
  }

  return (
    <>
      {listings.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {emptyLabel ?? t("noListings")}
        </p>
      ) : (
        <div className="space-y-2">
          {listings.map((listing) => {
            const syncStatus = computeOfferSyncStatus({
              syncStockEnabled: listing.syncStockEnabled,
              requestedVersion: listing.requestedVersion,
              lastSyncedVersion: listing.lastSyncedVersion,
              lastSyncError: listing.lastSyncError,
            });
            const isArchivedOffer =
              listing.offerPublicationStatus === "ARCHIVED";
            const publicationStatusKey = listing.offerPublicationStatus
              ? resolveOfferPublicationStatusKey(listing.offerPublicationStatus)
              : null;
            const canPullOfferStock =
              !isArchivedOffer &&
              variant.kind !== ProductVariantKind.BUNDLE &&
              listing.offerAvailableStock !== null &&
              listing.offerAvailableStock !== undefined &&
              listing.offerAvailableStock !== variant.totalOnHand;

            return (
              <div
                key={listing.id}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm",
                  isArchivedOffer && "opacity-75",
                )}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <EntityThumbnail
                    src={listing.offerImageUrl ?? null}
                    alt={listing.offerTitle ?? listing.externalOfferId}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="truncate font-medium text-foreground">
                      {listing.offerTitle ?? `#${listing.externalOfferId}`}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <span>
                        {listing.integrationName ??
                          listing.integrationProvider ??
                          "Marketplace"}
                      </span>
                      <Badge
                        variant="secondary"
                        className="font-mono text-[11px]"
                        translate="no"
                      >
                        #{listing.externalOfferId}
                      </Badge>
                      {listing.externalSku ? (
                        <span translate="no">SKU: {listing.externalSku}</span>
                      ) : null}
                      {listing.offerEan ? (
                        <span translate="no">EAN: {listing.offerEan}</span>
                      ) : null}
                      {listing.offerPriceGross ? (
                        <span className="font-medium text-foreground tabular-nums">
                          {formatMoney(
                            listing.offerPriceGross,
                            listing.offerCurrency ?? "PLN",
                            locale,
                          )}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                      {listing.offerPublicationStatus ? (
                        <StatusBadge
                          label={
                            publicationStatusKey
                              ? tProducts(publicationStatusKey)
                              : listing.offerPublicationStatus
                          }
                          tone={
                            listing.offerPublicationStatus === "ACTIVE"
                              ? "success"
                              : "neutral"
                          }
                        />
                      ) : null}
                      <StatusBadge
                        label={
                          syncStatus === OfferSyncStatus.SYNCED
                            ? t("syncSynced")
                            : syncStatus === OfferSyncStatus.FAILED
                              ? t("syncFailed")
                              : syncStatus === OfferSyncStatus.DISABLED
                                ? t("syncDisabled")
                                : t("syncPending")
                        }
                        tone={mapOfferSyncStatusTone(syncStatus)}
                      />
                      <span>
                        {listing.lastSyncedStock !== null
                          ? `${tProducts("columns.sellable")}: ${listing.lastSyncedStock}`
                          : t("syncPending")}
                      </span>
                      {listing.maxPublishedStock !== null ? (
                        <Badge
                          variant="outline"
                          className="text-[11px] tabular-nums"
                        >
                          {tProducts("stockCap.badge", {
                            max: listing.maxPublishedStock,
                          })}
                        </Badge>
                      ) : null}
                      {listing.offerAvailableStock !== null &&
                      listing.offerAvailableStock !== undefined ? (
                        <span>
                          {"· "}
                          {tProducts("offerPicker.channelStock", {
                            count: listing.offerAvailableStock,
                          })}
                        </span>
                      ) : null}
                      {listing.lastSyncedAt ? (
                        <span>
                          {"· "}
                          {t("lastSynced", {
                            date: formatTimestamp(listing.lastSyncedAt, locale),
                          })}
                        </span>
                      ) : null}
                    </div>
                    {listing.lastSyncError ? (
                      isSafeDomainDetail(listing.lastSyncError) ? (
                        <p className="break-words text-xs text-destructive">
                          {listing.lastSyncError}
                        </p>
                      ) : (
                        <div className="space-y-1 text-xs text-destructive">
                          <p>{tProducts("toasts.listingSyncFailedTitle")}</p>
                          <TechnicalDetailsDisclosure
                            details={{
                              rawDetail: sanitizeDiagnosticText(
                                listing.lastSyncError,
                              ),
                            }}
                          />
                        </div>
                      )
                    ) : null}
                  </div>
                </div>

                {(() => {
                  const safeUrl = toSafeExternalUrl(listing.offerExternalUrl);

                  return (
                    <DataTableRowActions
                      ariaLabel={tTable("rowActionsLabel", {
                        label: listing.externalOfferId,
                      })}
                      primaryAction={{
                        id: "sync-now",
                        label: t("syncNow"),
                        icon: (
                          <RefreshCw aria-hidden="true" className="size-4" />
                        ),
                        disabled:
                          isArchivedOffer ||
                          !listing.syncStockEnabled ||
                          syncMutation.isPending,
                        disabledReason: isArchivedOffer
                          ? t("archivedOfferSyncDisabled")
                          : !listing.syncStockEnabled
                            ? t("syncDisabledHint")
                            : undefined,
                        onSelect: () =>
                          syncMutation.mutate(
                            {
                              integrationId: listing.integrationId,
                              listingIds: [listing.id],
                            },
                            {
                              onSuccess: (res) => {
                                toast.success(
                                  tProducts("toasts.listingSyncEnqueuedTitle"),
                                  tProducts(
                                    "toasts.listingSyncEnqueuedDescription",
                                    { count: res.enqueuedListings },
                                  ),
                                );
                              },
                              onError: (err) => {
                                toast.error(
                                  tProducts("toasts.listingSyncFailedTitle"),
                                  presentError(err, {
                                    operationKind: "dispatch",
                                  }).description,
                                );
                              },
                            },
                          ),
                      }}
                      secondaryAction={{
                        id: "open-marketplace",
                        label: t("openOnMarketplace"),
                        icon: (
                          <ExternalLink aria-hidden="true" className="size-4" />
                        ),
                        href: safeUrl ?? undefined,
                        external: true,
                        hidden: !safeUrl,
                      }}
                      groups={[
                        {
                          id: "sync",
                          items: [
                            {
                              id: "toggle-sync",
                              label: listing.syncStockEnabled
                                ? t("disableSync")
                                : t("enableSync"),
                              icon: (
                                <Power aria-hidden="true" className="size-4" />
                              ),
                              disabled:
                                isArchivedOffer ||
                                updateListingMutation.isPending,
                              disabledReason: isArchivedOffer
                                ? t("archivedOfferSyncDisabled")
                                : undefined,
                              onSelect: () => {
                                const nextEnabled = !listing.syncStockEnabled;
                                updateListingMutation.mutate(
                                  {
                                    variantId: variant.id,
                                    listingId: listing.id,
                                    payload: { syncStockEnabled: nextEnabled },
                                  },
                                  {
                                    onSuccess: () => {
                                      if (nextEnabled) {
                                        toast.success(
                                          tProducts(
                                            "toasts.listingSyncEnabledTitle",
                                          ),
                                          tProducts(
                                            "toasts.listingSyncEnabledDescription",
                                          ),
                                        );
                                      } else {
                                        toast.success(
                                          tProducts(
                                            "toasts.listingSyncDisabledTitle",
                                          ),
                                        );
                                      }
                                    },
                                    onError: (err) => {
                                      toast.error(
                                        tProducts(
                                          "toasts.listingSyncToggleFailedTitle",
                                        ),
                                        presentError(err, {
                                          operationKind: "write",
                                        }).description,
                                      );
                                    },
                                  },
                                );
                              },
                            },
                            {
                              id: "pull-stock",
                              label: t("pullStockFromOffer"),
                              icon: (
                                <ArrowDownToLine
                                  aria-hidden="true"
                                  className="size-4"
                                />
                              ),
                              hidden: !canPullOfferStock,
                              disabled: adjustStockMutation.isPending,
                              onSelect: () => {
                                adjustStockMutation.reset();
                                setPendingPullListing({
                                  externalOfferId: listing.externalOfferId,
                                  offerStock: listing.offerAvailableStock ?? 0,
                                  maxPublishedStock: listing.maxPublishedStock,
                                  idempotencyKey: crypto.randomUUID(),
                                });
                              },
                            },
                            {
                              id: "stock-cap",
                              label:
                                listing.maxPublishedStock !== null
                                  ? tProducts("stockCap.editAction", {
                                      max: listing.maxPublishedStock,
                                    })
                                  : tProducts("stockCap.setAction"),
                              icon: (
                                <SlidersHorizontal
                                  aria-hidden="true"
                                  className="size-4"
                                />
                              ),
                              hidden: !offerMaxStockEnabled,
                              disabled: isArchivedOffer,
                              disabledReason: isArchivedOffer
                                ? t("archivedOfferSyncDisabled")
                                : undefined,
                              onSelect: () =>
                                setEditingStockCapListing(listing),
                            },
                          ],
                        },
                        {
                          id: "destructive",
                          items: [
                            {
                              id: "unlink",
                              label: t("unlink"),
                              icon: (
                                <Unlink aria-hidden="true" className="size-4" />
                              ),
                              variant: "destructive",
                              disabled: deleteListingMutation.isPending,
                              onSelect: () => {
                                deleteListingMutation.reset();
                                setPendingUnlink(listing);
                              },
                            },
                          ],
                        },
                      ]}
                    />
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmActionDialog
        open={Boolean(pendingUnlink)}
        onOpenChange={(open) => {
          if (!open) setPendingUnlink(null);
        }}
        title={t("unlinkConfirmTitle")}
        description={t("unlinkConfirmDescription", {
          offerId: pendingUnlink?.externalOfferId ?? "",
        })}
        confirmLabel={t("unlink")}
        pendingLabel={t("unlinking")}
        errorTitle={tProducts("toasts.listingUnlinkFailedTitle")}
        isPending={deleteListingMutation.isPending}
        error={deleteListingMutation.error}
        onConfirm={() => {
          if (!pendingUnlink) return;
          deleteListingMutation.mutate(
            {
              variantId: pendingUnlink.variantId,
              listingId: pendingUnlink.id,
            },
            {
              onSuccess: () => {
                setPendingUnlink(null);
                toast.success(tProducts("toasts.listingUnlinkedTitle"));
              },
              onError: (err) => {
                toast.error(
                  tProducts("toasts.listingUnlinkFailedTitle"),
                  presentError(err, { operationKind: "write" }).description,
                );
              },
            },
          );
        }}
      />

      <ConfirmActionDialog
        open={Boolean(pendingPullListing)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingPullListing(null);
          }
        }}
        title={t("pullStockTitle")}
        description={
          pendingPullListing
            ? `${t("pullStockDescription", {
                sku: variant.sku,
                currentOnHand: variant.totalOnHand,
                reserved: variant.totalReserved,
                offerStock: pendingPullListing.offerStock,
                offerId: pendingPullListing.externalOfferId,
              })}${
                pendingPullListing.maxPublishedStock !== null
                  ? ` ${tProducts("stockCap.pullWarning", {
                      max: pendingPullListing.maxPublishedStock,
                    })}`
                  : ""
              }`
            : ""
        }
        confirmLabel={
          pendingPullListing
            ? t("pullStockConfirm", {
                offerStock: pendingPullListing.offerStock,
              })
            : t("pullStockFromOffer")
        }
        pendingLabel={t("saving")}
        errorTitle={t("pullStockErrorTitle")}
        error={adjustStockMutation.error}
        isPending={adjustStockMutation.isPending || pullLevelQuery.isLoading}
        onConfirm={() => {
          if (!pendingPullListing) return;
          if (!pendingPullLevel) {
            toast.error(t("pullStockErrorTitle"));
            return;
          }
          adjustStockMutation.mutate(
            {
              payload: {
                mode: "SET",
                variantId: variant.id,
                quantity: pendingPullListing.offerStock,
                expectedStockVersion: pendingPullLevel.stockVersion,
                reason: t("pullStockReason", {
                  offerId: pendingPullListing.externalOfferId,
                }),
              },
              idempotencyKey: pendingPullListing.idempotencyKey,
            },
            {
              onSuccess: () => {
                toast.success(t("pullStockSuccessTitle"));
                setPendingPullListing(null);
              },
              onError: (err) => {
                toast.error(
                  t("pullStockErrorTitle"),
                  presentError(err, { operationKind: "dispatch" }).description,
                );
              },
            },
          );
        }}
      />
      <ListingStockCapDialog
        open={Boolean(editingStockCapListing)}
        onOpenChange={(open) => {
          if (!open) setEditingStockCapListing(null);
        }}
        productId={productId}
        variantId={variant.id}
        listingId={editingStockCapListing?.id ?? ""}
        offerTitle={
          editingStockCapListing?.offerTitle ??
          `#${editingStockCapListing?.externalOfferId ?? ""}`
        }
        externalOfferId={editingStockCapListing?.externalOfferId ?? ""}
        currentMaxPublishedStock={
          editingStockCapListing?.maxPublishedStock ?? null
        }
        realSellableStock={variant.totalSellable}
        syncStockEnabled={editingStockCapListing?.syncStockEnabled ?? true}
      />
    </>
  );
}
