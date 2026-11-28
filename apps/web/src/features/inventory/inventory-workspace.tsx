"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Search, SlidersHorizontal, Warehouse } from "lucide-react";
import type { InventoryLevel } from "@openbase/contracts";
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
import { formatTimestamp } from "@/lib/formatters";
import {
  useInfiniteInventoryLevels,
  useInfiniteInventoryMovements,
  useWarehouses,
} from "./use-inventory-queries";
import { StockAdjustmentDialog } from "./stock-adjustment-dialog";

export function InventoryWorkspace() {
  const t = useTranslations("inventory");
  const [activeTab, setActiveTab] = useState<"levels" | "movements">("levels");
  const [warehouseId, setWarehouseId] = useState<string>("ALL");
  const [skuSearch, setSkuSearch] = useState("");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [adjustingLevel, setAdjustingLevel] = useState<InventoryLevel | null>(
    null,
  );

  const warehousesQuery = useWarehouses();
  const levelsQuery = useInfiniteInventoryLevels({
    warehouseId: warehouseId !== "ALL" ? warehouseId : undefined,
    sku: skuSearch.trim() || undefined,
    hasLowStock: lowStockOnly ? true : undefined,
  });
  const movementsQuery = useInfiniteInventoryMovements({
    warehouseId: warehouseId !== "ALL" ? warehouseId : undefined,
  });

  const warehouseList = warehousesQuery.data?.data ?? [];
  const selectedWarehouse = warehouseList.find((w) => w.id === warehouseId);
  const selectedWarehouseLabel = selectedWarehouse
    ? `${selectedWarehouse.code} — ${selectedWarehouse.name}`
    : t("allWarehouses");
  const levels = levelsQuery.data?.pages.flatMap((p) => p.data) ?? [];
  const movements = movementsQuery.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            variant={activeTab === "levels" ? "default" : "outline"}
            size="sm"
            onClick={() => setActiveTab("levels")}
          >
            {t("levelsTab")}
          </Button>
          <Button
            variant={activeTab === "movements" ? "default" : "outline"}
            size="sm"
            onClick={() => setActiveTab("movements")}
          >
            {t("movementsTab")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={warehouseId}
            onValueChange={(val) => val && setWarehouseId(val)}
          >
            <SelectTrigger className="w-48">
              <SelectValue>{selectedWarehouseLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t("allWarehouses")}</SelectItem>
              {warehouseList.map((wh) => (
                <SelectItem key={wh.id} value={wh.id}>
                  {wh.code} — {wh.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {activeTab === "levels" ? (
            <>
              <div className="relative w-56">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
                />
                <Input
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  placeholder={t("skuPlaceholder")}
                  className="pl-8"
                />
              </div>

              <Button
                variant={lowStockOnly ? "default" : "outline"}
                size="sm"
                onClick={() => setLowStockOnly((v) => !v)}
              >
                {t("lowStockOnly")}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {activeTab === "levels" ? (
        levelsQuery.isLoading ? (
          <QueryLoadingCard loadingLabel={t("levelsTab")} />
        ) : levelsQuery.isError ? (
          <QueryErrorCard
            title={t("levelsTab")}
            error={levelsQuery.error}
            onRetry={() => void levelsQuery.refetch()}
          />
        ) : levels.length === 0 ? (
          <EmptyState
            icon={<Warehouse className="size-8" aria-hidden="true" />}
            title={t("emptyTitle")}
            description={t("emptyDescription")}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("columns.sku")}</TableHead>
                  <TableHead>{t("columns.product")}</TableHead>
                  <TableHead>{t("columns.warehouse")}</TableHead>
                  <TableHead className="text-right">
                    {t("columns.onHand")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("columns.reserved")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("columns.unreserved")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("columns.safetyStock")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("columns.sellable")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("columns.version")}
                  </TableHead>
                  <TableHead className="text-right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {levels.map((lvl) => (
                  <TableRow key={lvl.id}>
                    <TableCell className="font-mono text-xs">
                      {lvl.sku}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{lvl.productName}</div>
                      <div className="text-xs text-muted-foreground">
                        {lvl.variantName}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{lvl.warehouseCode}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {lvl.onHand}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {lvl.reserved}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {lvl.unreserved < 0 ? (
                        <Badge variant="destructive">{lvl.unreserved}</Badge>
                      ) : (
                        lvl.unreserved
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {lvl.safetyStock}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {lvl.sellable}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      v{lvl.stockVersion} / r{lvl.aggregateRevision}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setAdjustingLevel(lvl)}
                      >
                        <SlidersHorizontal
                          aria-hidden="true"
                          className="mr-1.5 size-3.5"
                        />
                        {t("adjustButton")}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {levelsQuery.hasNextPage ? (
              <div className="border-t p-3 text-center">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={levelsQuery.isFetchingNextPage}
                  onClick={() => void levelsQuery.fetchNextPage()}
                >
                  {t("loadMore")}
                </Button>
              </div>
            ) : null}
          </div>
        )
      ) : movementsQuery.isLoading ? (
        <QueryLoadingCard loadingLabel={t("movementsTab")} />
      ) : movementsQuery.isError ? (
        <QueryErrorCard
          title={t("movementsTab")}
          error={movementsQuery.error}
          onRetry={() => void movementsQuery.refetch()}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("movements.type")}</TableHead>
                <TableHead>{t("movements.warehouse")}</TableHead>
                <TableHead>{t("movements.sku")}</TableHead>
                <TableHead className="text-right">
                  {t("movements.deltaOnHand")}
                </TableHead>
                <TableHead className="text-right">
                  {t("movements.deltaReserved")}
                </TableHead>
                <TableHead className="text-right">
                  {t("movements.resulting")}
                </TableHead>
                <TableHead>{t("movements.reason")}</TableHead>
                <TableHead>{t("movements.createdAt")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movements.map((mov) => (
                <TableRow key={mov.id}>
                  <TableCell>
                    <Badge variant="secondary">{mov.type}</Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {mov.warehouseCode ?? mov.warehouseId}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {mov.sku ?? mov.variantId}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {mov.deltaOnHand > 0
                      ? `+${mov.deltaOnHand}`
                      : mov.deltaOnHand}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {mov.deltaReserved > 0
                      ? `+${mov.deltaReserved}`
                      : mov.deltaReserved}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {mov.resultingOnHand} / {mov.resultingReserved}
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                    {mov.reason ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatTimestamp(mov.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {movementsQuery.hasNextPage ? (
            <div className="border-t p-3 text-center">
              <Button
                variant="outline"
                size="sm"
                disabled={movementsQuery.isFetchingNextPage}
                onClick={() => void movementsQuery.fetchNextPage()}
              >
                {t("loadMore")}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <StockAdjustmentDialog
        level={adjustingLevel}
        onClose={() => setAdjustingLevel(null)}
      />
    </div>
  );
}
