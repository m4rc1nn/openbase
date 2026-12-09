"use client";

import { useState } from "react";
import { toSafeExternalUrl } from "@/lib/safe-url";
import {
  computeOfferSyncStatus,
  OfferSyncStatus,
  type ProductListing,
  type ProductVariant,
} from "@openbase/contracts";
import {
  ArrowDownToLine,
  ExternalLink,
  RefreshCw,
  SlidersHorizontal,
  Unlink,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useFeatureFlags } from "@/components/layout/auth-context";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { useToast } from "@/components/openbase/toast-provider";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  useAdjustStockMutation,
  useInfiniteInventoryLevels,
} from "@/features/inventory/use-inventory-queries";
import { isApiProblemError } from "@/lib/api/errors";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import {
  useDeleteListingMutation,
  useTriggerInventorySyncMutation,
  useUpdateListingMutation,
} from "./use-products-queries";
import { ListingStockCapDialog } from "./listing-stock-cap-dialog";

export interface VariantOffersListProps {
  readonly productId: string;
  readonly variant: ProductVariant;
  readonly listings: readonly ProductListing[];
  readonly isLoading?: boolean;
}

export function VariantOffersList({
  productId,
  variant,
  listings,
  isLoading = false,
}: VariantOffersListProps) {
  const t = useTranslations("products.detail");
  const tProducts = useTranslations("products");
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
        <p className="text-xs text-muted-foreground">{t("noListings")}</p>
      ) : (
        <div className="space-y-2">
          {listings.map((listing) => {
            const syncStatus = computeOfferSyncStatus({
              syncStockEnabled: listing.syncStockEnabled,
              requestedVersion: listing.requestedVersion,
              lastSyncedVersion: listing.lastSyncedVersion,
              lastSyncError: listing.lastSyncError,
            });
            const canPullOfferStock =
              listing.offerAvailableStock !== null &&
              listing.offerAvailableStock !== undefined &&
              listing.offerAvailableStock !== variant.totalOnHand;

            return (
              <div
                key={listing.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm"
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
                        <Badge
                          variant={
                            listing.offerPublicationStatus === "ACTIVE"
                              ? "secondary"
                              : "outline"
                          }
                          translate="no"
                        >
                          {listing.offerPublicationStatus}
                        </Badge>
                      ) : null}
                      <Badge
                        variant={
                          syncStatus === OfferSyncStatus.FAILED
                            ? "destructive"
                            : syncStatus === OfferSyncStatus.SYNCED
                              ? "secondary"
                              : "outline"
                        }
                      >
                        {syncStatus === OfferSyncStatus.SYNCED
                          ? t("syncSynced")
                          : syncStatus === OfferSyncStatus.FAILED
                            ? t("syncFailed")
                            : syncStatus === OfferSyncStatus.DISABLED
                              ? t("syncDisabled")
                              : t("syncPending")}
                      </Badge>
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
                      <p className="text-xs text-destructive">
                        {listing.lastSyncError}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {offerMaxStockEnabled ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingStockCapListing(listing)}
                    >
                      <SlidersHorizontal
                        aria-hidden="true"
                        className="size-3.5"
                      />
                      <span className="hidden sm:inline">
                        {listing.maxPublishedStock !== null
                          ? tProducts("stockCap.editAction", {
                              max: listing.maxPublishedStock,
                            })
                          : tProducts("stockCap.setAction")}
                      </span>
                    </Button>
                  ) : null}
                  {canPullOfferStock ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="outline"
                      disabled={adjustStockMutation.isPending}
                      onClick={() => {
                        adjustStockMutation.reset();
                        setPendingPullListing({
                          externalOfferId: listing.externalOfferId,
                          offerStock: listing.offerAvailableStock ?? 0,
                          maxPublishedStock: listing.maxPublishedStock,
                          idempotencyKey: crypto.randomUUID(),
                        });
                      }}
                      aria-label={t("pullStockFromOffer")}
                      title={t("pullStockFromOffer")}
                    >
                      <ArrowDownToLine
                        aria-hidden="true"
                        className="size-3.5"
                      />
                    </Button>
                  ) : null}
                  {(() => {
                    const safeUrl = toSafeExternalUrl(listing.offerExternalUrl);
                    return safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(
                          buttonVariants({
                            size: "icon-sm",
                            variant: "outline",
                          }),
                        )}
                        aria-label={t("openOnMarketplace")}
                        title={t("openOnMarketplace")}
                      >
                        <ExternalLink aria-hidden="true" className="size-3.5" />
                      </a>
                    ) : null;
                  })()}
                  <Button
                    type="button"
                    size="sm"
                    variant={listing.syncStockEnabled ? "outline" : "default"}
                    disabled={updateListingMutation.isPending}
                    onClick={() => {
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
                                tProducts("toasts.listingSyncEnabledTitle"),
                                tProducts(
                                  "toasts.listingSyncEnabledDescription",
                                ),
                              );
                            } else {
                              toast.success(
                                tProducts("toasts.listingSyncDisabledTitle"),
                              );
                            }
                          },
                          onError: (err) => {
                            toast.error(
                              tProducts("toasts.listingSyncToggleFailedTitle"),
                              isApiProblemError(err)
                                ? (err.detail ?? err.title)
                                : err.message,
                            );
                          },
                        },
                      );
                    }}
                  >
                    <span>
                      {listing.syncStockEnabled
                        ? t("disableSync")
                        : t("enableSync")}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      !listing.syncStockEnabled || syncMutation.isPending
                    }
                    onClick={() =>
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
                              isApiProblemError(err)
                                ? (err.detail ?? err.title)
                                : err.message,
                            );
                          },
                        },
                      )
                    }
                    aria-label={t("syncNow")}
                    title={
                      !listing.syncStockEnabled
                        ? t("syncDisabledHint")
                        : t("syncNow")
                    }
                  >
                    <RefreshCw aria-hidden="true" className="size-3.5" />
                    <span className="hidden sm:inline">{t("syncNow")}</span>
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    disabled={deleteListingMutation.isPending}
                    onClick={() => {
                      deleteListingMutation.reset();
                      setPendingUnlink(listing);
                    }}
                    aria-label={t("unlink")}
                    title={t("unlink")}
                    className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Unlink aria-hidden="true" className="size-3.5" />
                  </Button>
                </div>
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
                  isApiProblemError(err)
                    ? (err.detail ?? err.title)
                    : err.message,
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
          adjustStockMutation.mutate(
            {
              payload: {
                mode: "SET",
                variantId: variant.id,
                quantity: pendingPullListing.offerStock,
                expectedStockVersion: pendingPullLevel?.stockVersion ?? 0,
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
                  isApiProblemError(err)
                    ? (err.detail ?? err.title)
                    : err.message,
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
