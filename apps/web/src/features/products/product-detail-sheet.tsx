"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Link2, RefreshCw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  QueryErrorCard,
  QueryLoadingCard,
} from "@/components/openbase/query-state-cards";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import {
  useCreateListingMutation,
  useDeleteListingMutation,
  useProductDetail,
  useTriggerInventorySyncMutation,
} from "./use-products-queries";

export interface ProductDetailSheetProps {
  readonly productId: string | null;
  readonly onClose: () => void;
}

export function ProductDetailSheet({
  productId,
  onClose,
}: ProductDetailSheetProps) {
  const t = useTranslations("products.detail");
  const detailQuery = useProductDetail(productId);
  const integrationsQuery = useIntegrationsListQuery();

  const createListingMutation = useCreateListingMutation(productId ?? "");
  const deleteListingMutation = useDeleteListingMutation(productId ?? "");
  const syncMutation = useTriggerInventorySyncMutation();

  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [integrationId, setIntegrationId] = useState<string>("");
  const [externalOfferId, setExternalOfferId] = useState<string>("");
  const [externalSku, setExternalSku] = useState<string>("");

  const product = detailQuery.data?.product;
  const listings = detailQuery.data?.listings ?? [];
  const marketplaceIntegrations = (integrationsQuery.data?.data ?? []).filter(
    (i) => i.type === "MARKETPLACE",
  );

  const activeVariantId = selectedVariantId || product?.variants[0]?.id || "";
  const selectedVariantObj = product?.variants.find(
    (v) => v.id === activeVariantId,
  );
  const selectedIntegrationObj = marketplaceIntegrations.find(
    (i) => i.id === integrationId,
  );

  const handleLinkOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVariantId || !integrationId || !externalOfferId.trim()) {
      return;
    }

    await createListingMutation.mutateAsync({
      variantId: activeVariantId,
      payload: {
        integrationId,
        externalOfferId: externalOfferId.trim(),
        externalSku: externalSku.trim() || undefined,
        syncStockEnabled: true,
      },
    });

    setExternalOfferId("");
    setExternalSku("");
  };

  return (
    <Sheet
      open={Boolean(productId)}
      onOpenChange={(open) => !open && onClose()}
    >
      <SheetContent
        side="right"
        className="w-full overflow-y-auto p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle className="pr-8 text-base">
            {product?.name ?? "Product"}
          </SheetTitle>
          <SheetDescription className="font-mono text-xs">
            {product?.category ?? product?.id ?? ""}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 p-6">
          {detailQuery.isLoading ? (
            <QueryLoadingCard loadingLabel={t("variants")} />
          ) : detailQuery.isError ? (
            <QueryErrorCard
              title={t("variants")}
              error={detailQuery.error}
              onRetry={() => void detailQuery.refetch()}
            />
          ) : product ? (
            <>
              <section className="space-y-3">
                <h3 className="text-sm font-semibold">{t("variants")}</h3>
                <div className="space-y-2">
                  {product.variants.map((variant) => (
                    <div
                      key={variant.id}
                      className="rounded-lg border p-3 text-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium">{variant.name}</div>
                          <div className="font-mono text-xs text-muted-foreground">
                            SKU: {variant.sku}
                            {variant.ean ? ` · EAN: ${variant.ean}` : ""}
                          </div>
                        </div>
                        <Badge variant="outline">
                          rev {variant.aggregateRevision}
                        </Badge>
                      </div>
                      <div className="mt-2 grid grid-cols-4 gap-2 text-xs text-muted-foreground">
                        <div>
                          OH:{" "}
                          <span className="font-medium text-foreground">
                            {variant.totalOnHand}
                          </span>
                        </div>
                        <div>
                          Res:{" "}
                          <span className="font-medium text-foreground">
                            {variant.totalReserved}
                          </span>
                        </div>
                        <div>
                          Sellable:{" "}
                          <span className="font-medium text-foreground">
                            {variant.totalSellable}
                          </span>
                        </div>
                        <div className="text-right font-medium text-foreground">
                          {variant.priceGross} {variant.currency}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold">{t("listings")}</h3>

                {listings.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("noListings")}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {listings.map((listing) => (
                      <div
                        key={listing.id}
                        className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">
                              {listing.integrationName ??
                                listing.integrationProvider ??
                                "Marketplace"}
                            </span>
                            <Badge variant="secondary">
                              {listing.externalOfferId}
                            </Badge>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            Synced:{" "}
                            {listing.lastSyncedStock !== null
                              ? `${listing.lastSyncedStock} (v${listing.lastSyncedVersion})`
                              : "Pending"}
                            {listing.lastSyncError
                              ? ` · Error: ${listing.lastSyncError}`
                              : ""}
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={syncMutation.isPending}
                            onClick={() =>
                              syncMutation.mutate({
                                integrationId: listing.integrationId,
                                variantIds: [listing.variantId],
                              })
                            }
                            title={t("syncNow")}
                          >
                            <RefreshCw
                              aria-hidden="true"
                              className="size-3.5"
                            />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={deleteListingMutation.isPending}
                            onClick={() =>
                              deleteListingMutation.mutate({
                                variantId: listing.variantId,
                                listingId: listing.id,
                              })
                            }
                            title={t("unlink")}
                          >
                            <Trash2 aria-hidden="true" className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={handleLinkOffer}
                  className="space-y-3 rounded-lg border bg-muted/30 p-3"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Link2 aria-hidden="true" className="size-3.5" />
                    {t("linkOffer")}
                  </div>

                  {createListingMutation.error ? (
                    <ProblemAlert
                      error={createListingMutation.error}
                      title={t("linkOffer")}
                    />
                  ) : null}

                  {product.variants.length > 1 ? (
                    <div className="space-y-1">
                      <span className="text-xs font-medium">Variant</span>
                      <Select
                        value={activeVariantId}
                        onValueChange={(val) =>
                          val && setSelectedVariantId(val)
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue>
                            {selectedVariantObj
                              ? `${selectedVariantObj.sku} — ${selectedVariantObj.name}`
                              : ""}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {product.variants.map((v) => (
                            <SelectItem key={v.id} value={v.id}>
                              {v.sku} — {v.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}

                  <div className="space-y-1">
                    <span className="text-xs font-medium">
                      {t("integration")}
                    </span>
                    <Select
                      value={integrationId}
                      onValueChange={(val) => val && setIntegrationId(val)}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select marketplace">
                          {selectedIntegrationObj
                            ? `${selectedIntegrationObj.name} (${selectedIntegrationObj.provider})`
                            : "Select marketplace"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {marketplaceIntegrations.map((int) => (
                          <SelectItem key={int.id} value={int.id}>
                            {int.name} ({int.provider})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        className="text-xs font-medium"
                        htmlFor="listing-offer-id"
                      >
                        {t("offerId")}
                      </label>
                      <Input
                        id="listing-offer-id"
                        required
                        value={externalOfferId}
                        onChange={(e) => setExternalOfferId(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        className="text-xs font-medium"
                        htmlFor="listing-ext-sku"
                      >
                        {t("externalSku")}
                      </label>
                      <Input
                        id="listing-ext-sku"
                        value={externalSku}
                        onChange={(e) => setExternalSku(e.target.value)}
                      />
                    </div>
                  </div>

                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      createListingMutation.isPending ||
                      !integrationId ||
                      !externalOfferId.trim()
                    }
                  >
                    {t("linkSubmit")}
                  </Button>
                </form>
              </section>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
