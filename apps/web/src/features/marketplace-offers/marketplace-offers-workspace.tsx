"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link2, RefreshCw, Search, Unlink, Wand2 } from "lucide-react";
import {
  OfferLinkFilter,
  type MarketplaceOfferSummary,
} from "@openbase/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/openbase/empty-state";
import {
  QueryErrorCard,
  QueryLoadingCard,
} from "@/components/openbase/query-state-cards";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import {
  useInfiniteMarketplaceOffers,
  useSyncMarketplaceOffersMutation,
  useUnpairMarketplaceOfferMutation,
} from "./use-marketplace-offers-queries";
import { PairOfferDialog } from "./pair-offer-dialog";
import { AutoPairDialog } from "./auto-pair-dialog";

export function MarketplaceOffersWorkspace() {
  const t = useTranslations("marketplaceOffers");
  const [linkStatus, setLinkStatus] = useState<OfferLinkFilter>(
    OfferLinkFilter.ALL,
  );
  const [search, setSearch] = useState("");
  const [pairingOffer, setPairingOffer] =
    useState<MarketplaceOfferSummary | null>(null);
  const [autoPairOpen, setAutoPairOpen] = useState(false);
  const [pollingUntil, setPollingUntil] = useState<number>(0);

  const integrationsQuery = useIntegrationsListQuery();
  const activeMarketplace = (integrationsQuery.data?.data ?? []).find(
    (i) => i.type === "MARKETPLACE" && i.status === "ACTIVE",
  );

  const offersQuery = useInfiniteMarketplaceOffers({
    linkStatus,
    search: search.trim() || undefined,
  });

  useEffect(() => {
    if (pollingUntil <= Date.now()) return;
    const interval = setInterval(() => {
      if (Date.now() > pollingUntil) {
        setPollingUntil(0);
        clearInterval(interval);
        return;
      }
      void offersQuery.refetch();
    }, 2000);
    return () => clearInterval(interval);
  }, [pollingUntil, offersQuery]);

  const syncMutation = useSyncMarketplaceOffersMutation();
  const unpairMutation = useUnpairMarketplaceOfferMutation();

  const offers = offersQuery.data?.pages.flatMap((p) => p.data) ?? [];
  const summary = offersQuery.data?.pages[0]?.summary ?? {
    total: 0,
    linked: 0,
    unlinked: 0,
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">
              {t("summaryTotal")}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.total}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">
              {t("summaryLinked")}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.linked}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">
              {t("summaryUnlinked")}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.unlinked}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={linkStatus === OfferLinkFilter.ALL ? "default" : "outline"}
            onClick={() => setLinkStatus(OfferLinkFilter.ALL)}
          >
            {t("filterAll")}
          </Button>
          <Button
            size="sm"
            variant={
              linkStatus === OfferLinkFilter.LINKED ? "default" : "outline"
            }
            onClick={() => setLinkStatus(OfferLinkFilter.LINKED)}
          >
            {t("filterLinked")}
          </Button>
          <Button
            size="sm"
            variant={
              linkStatus === OfferLinkFilter.UNLINKED ? "default" : "outline"
            }
            onClick={() => setLinkStatus(OfferLinkFilter.UNLINKED)}
          >
            {t("filterUnlinked")}
          </Button>

          <div className="relative w-72">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="pl-8"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={!activeMarketplace || syncMutation.isPending}
            onClick={() => {
              if (!activeMarketplace) return;
              syncMutation.mutate(activeMarketplace.id, {
                onSuccess: () => setPollingUntil(Date.now() + 12_000),
              });
            }}
          >
            <RefreshCw aria-hidden="true" className="mr-1.5 size-4" />
            {syncMutation.isPending ? t("fetching") : t("fetchButton")}
          </Button>
          <Button onClick={() => setAutoPairOpen(true)}>
            <Wand2 aria-hidden="true" className="mr-1.5 size-4" />
            {t("autoPairButton")}
          </Button>
        </div>
      </div>

      {offersQuery.isLoading ? (
        <QueryLoadingCard loadingLabel={t("pageTitle")} />
      ) : offersQuery.isError ? (
        <QueryErrorCard
          title={t("pageTitle")}
          error={offersQuery.error}
          onRetry={() => void offersQuery.refetch()}
        />
      ) : offers.length === 0 ? (
        <EmptyState
          icon={<Link2 className="size-8" aria-hidden="true" />}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.offer")}</TableHead>
                <TableHead>{t("columns.externalSku")}</TableHead>
                <TableHead className="text-right">
                  {t("columns.stock")}
                </TableHead>
                <TableHead className="text-right">
                  {t("columns.price")}
                </TableHead>
                <TableHead>{t("columns.linkedVariant")}</TableHead>
                <TableHead className="text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {offers.map((offer) => (
                <TableRow key={offer.id}>
                  <TableCell>
                    <div className="font-medium">{offer.name}</div>
                    <div className="font-mono text-xs text-muted-foreground">
                      {offer.integrationName} · {offer.externalOfferId}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {offer.externalSku ?? "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {offer.availableStock}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {offer.priceGross} {offer.currency}
                  </TableCell>
                  <TableCell>
                    {offer.linkedVariant ? (
                      <div>
                        <Badge variant="default">
                          {offer.linkedVariant.sku}
                        </Badge>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {offer.linkedVariant.productName}
                        </div>
                      </div>
                    ) : (
                      <Badge variant="secondary">{t("filterUnlinked")}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPairingOffer(offer)}
                      >
                        <Link2 aria-hidden="true" className="mr-1 size-3.5" />
                        {t("pairButton")}
                      </Button>
                      {offer.linkedVariant ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={unpairMutation.isPending}
                          onClick={() => unpairMutation.mutate(offer.id)}
                          title={t("unpairButton")}
                        >
                          <Unlink aria-hidden="true" className="size-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {offersQuery.hasNextPage ? (
            <div className="border-t p-3 text-center">
              <Button
                variant="outline"
                size="sm"
                disabled={offersQuery.isFetchingNextPage}
                onClick={() => void offersQuery.fetchNextPage()}
              >
                {t("loadMore")}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <PairOfferDialog
        offer={pairingOffer}
        onClose={() => setPairingOffer(null)}
      />
      <AutoPairDialog
        open={autoPairOpen}
        onOpenChange={setAutoPairOpen}
        integrationId={activeMarketplace?.id}
      />
    </div>
  );
}
