"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Download, Package, Plus, Search } from "lucide-react";
import { ProductStatus } from "@openbase/contracts";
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
import { useInfiniteProducts } from "./use-products-queries";
import { ProductFormDialog } from "./product-form-dialog";
import { ProductDetailSheet } from "./product-detail-sheet";
import { ImportOffersDialog } from "./import-offers-dialog";

export function ProductsCatalog() {
  const t = useTranslations("products");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [searchInput, setSearchInput] = useState(
    searchParams.get("search") ?? "",
  );
  const [statusFilter, setStatusFilter] = useState<string>(
    searchParams.get("status") ?? "ALL",
  );
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const selectedProductId = searchParams.get("productId");

  const productsQuery = useInfiniteProducts({
    search: searchInput.trim() || undefined,
    status:
      statusFilter === ProductStatus.ACTIVE ||
      statusFilter === ProductStatus.ARCHIVED
        ? statusFilter
        : undefined,
    hasLowStock: lowStockOnly ? true : undefined,
  });

  const products = productsQuery.data?.pages.flatMap((p) => p.data) ?? [];

  const updateProductIdParam = (productId: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (productId) {
      next.set("productId", productId);
    } else {
      next.delete("productId");
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-72">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
            />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="pl-8"
            />
          </div>

          <Select
            value={statusFilter}
            onValueChange={(val) => val && setStatusFilter(val)}
          >
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t("allStatuses")}</SelectItem>
              <SelectItem value={ProductStatus.ACTIVE}>
                {t("statusActive")}
              </SelectItem>
              <SelectItem value={ProductStatus.ARCHIVED}>
                {t("statusArchived")}
              </SelectItem>
            </SelectContent>
          </Select>

          <Button
            variant={lowStockOnly ? "default" : "outline"}
            size="sm"
            onClick={() => setLowStockOnly((v) => !v)}
          >
            {t("lowStockOnly")}
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setImportOpen(true)}>
            <Download aria-hidden="true" className="mr-1.5 size-4" />
            {t("importButton")}
          </Button>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden="true" className="mr-1.5 size-4" />
            {t("createButton")}
          </Button>
        </div>
      </div>

      {productsQuery.isLoading ? (
        <QueryLoadingCard loadingLabel={t("pageTitle")} />
      ) : productsQuery.isError ? (
        <QueryErrorCard
          title={t("pageTitle")}
          error={productsQuery.error}
          onRetry={() => void productsQuery.refetch()}
        />
      ) : products.length === 0 ? (
        <EmptyState
          icon={<Package className="size-8" aria-hidden="true" />}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.product")}</TableHead>
                <TableHead>{t("columns.sku")}</TableHead>
                <TableHead className="text-right">
                  {t("columns.price")}
                </TableHead>
                <TableHead className="text-right">
                  {t("columns.onHand")}
                </TableHead>
                <TableHead className="text-right">
                  {t("columns.reserved")}
                </TableHead>
                <TableHead className="text-right">
                  {t("columns.sellable")}
                </TableHead>
                <TableHead className="text-right">
                  {t("columns.listings")}
                </TableHead>
                <TableHead>{t("columns.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((product) => {
                const primary = product.variants[0];
                const totalOnHand = product.variants.reduce(
                  (s, v) => s + v.totalOnHand,
                  0,
                );
                const totalReserved = product.variants.reduce(
                  (s, v) => s + v.totalReserved,
                  0,
                );
                const totalSellable = product.variants.reduce(
                  (s, v) => s + v.totalSellable,
                  0,
                );
                const totalListings = product.variants.reduce(
                  (s, v) => s + v.listingsCount,
                  0,
                );

                return (
                  <TableRow
                    key={product.id}
                    className="cursor-pointer"
                    onClick={() => updateProductIdParam(product.id)}
                  >
                    <TableCell className="font-medium">
                      <div>{product.name}</div>
                      {product.category ? (
                        <div className="text-xs text-muted-foreground">
                          {product.category}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {primary?.sku ?? "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {primary
                        ? `${primary.priceGross} ${primary.currency}`
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {totalOnHand}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {totalReserved}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {totalSellable}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {totalListings}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          product.status === ProductStatus.ACTIVE
                            ? "default"
                            : "secondary"
                        }
                      >
                        {product.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          {productsQuery.hasNextPage ? (
            <div className="border-t p-3 text-center">
              <Button
                variant="outline"
                size="sm"
                disabled={productsQuery.isFetchingNextPage}
                onClick={() => void productsQuery.fetchNextPage()}
              >
                {t("loadMore")}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <ProductFormDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ImportOffersDialog open={importOpen} onOpenChange={setImportOpen} />
      <ProductDetailSheet
        productId={selectedProductId}
        onClose={() => updateProductIdParam(null)}
      />
    </div>
  );
}
