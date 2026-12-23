"use client";

import { LotButtons, LotDialog, LotSheet, type LotAction } from "./lot-actions";
import type { InventoryLot } from "@openbase/contracts";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { PageHeader } from "@/components/openbase/page-header";
import { useAuth } from "@/components/layout/auth-context";
import {
  QueryErrorCard,
  QueryLoadingCard,
} from "@/components/openbase/query-state-cards";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatTimestamp } from "@/lib/formatters";
import {
  useInfiniteInventoryLevels,
  useInfiniteInventoryMovements,
  useInventoryLots,
} from "@/features/products/use-inventory-queries";
import { formatIsoCalendarDate } from "@/features/products/expiry";
import { useDebouncedValue } from "@/components/openbase/entity-picker-dialog";
import {
  InventoryMovementType,
  type InventoryLevelsQuery,
} from "@openbase/contracts";
import { useAdjustStockMutation } from "@/features/products/use-inventory-queries";
import type { InventoryLevel } from "@openbase/contracts";
import { useState } from "react";
import { isInteractiveEventTarget } from "@/components/data-table/row-interaction";
import { Minus, Plus } from "lucide-react";
import { InventoryMovementPanel } from "./inventory-movement-panel";
import type { Mode as InventoryMovementMode } from "./inventory-movement-panel";

function MinimumStockCell({ row }: { row: InventoryLevel }) {
  const t = useTranslations("inventoryWorkspace");
  const [value, setValue] = useState(String(row.safetyStock));
  const [saved, setSaved] = useState(String(row.safetyStock));
  const adjustStock = useAdjustStockMutation();
  const { user } = useAuth();
  const canWrite = Boolean(user?.scopes.includes("inventory:write"));

  async function save() {
    const quantity = Number(value.trim());
    if (!Number.isInteger(quantity) || quantity < 0 || value === saved) return;
    try {
      await adjustStock.mutateAsync({
        idempotencyKey: crypto.randomUUID(),
        payload: {
          mode: "SET",
          variantId: row.variantId,
          quantity: row.onHand,
          expectedStockVersion: row.stockVersion,
          safetyStock: quantity,
          reason: t("minimumStockReason"),
        },
      });
      setSaved(String(quantity));
    } catch {
      setValue(saved);
    }
  }

  return (
    <form
      className="flex justify-end"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <input
        aria-label={`${row.productName} ${t("minimumStock")}`}
        className="h-9 w-20 rounded-md border border-input bg-background px-2 text-right tabular-nums disabled:opacity-70"
        type="number"
        min="0"
        step="1"
        value={value}
        disabled={!canWrite || adjustStock.isPending}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if (event.key === "Enter") void save();
          if (event.key === "Escape") setValue(saved);
        }}
      />
    </form>
  );
}

type InventoryView = "stock" | "movements" | "lots";

const windows = ["expired", "7", "14", "30", "60", "90", "undated"] as const;
const cards = [
  ["expired", "expired"],
  ["7", "week"],
  ["14", "fortnight"],
  ["30", "month"],
  ["undated", "undated"],
] as const;
const columns = [
  ["productName", "product"],
  ["soldLast30Days", "soldLast30Days"],
  ["onHand", "physical"],
  ["reserved", "reserved"],
  ["safetyStock", "minimumStock"],
  ["expiring30", "expiring30"],
] as const;
const field = "h-10 rounded-md border border-input bg-background px-3 text-sm";

export function InventoryWorkspace() {
  const params = useSearchParams();
  return <InventoryContent key={params.toString()} />;
}
function InventoryContent() {
  const t = useTranslations("inventoryWorkspace");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const { user } = useAuth();
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));
  const [movementPanelOpen, setMovementPanelOpen] = useState(false);
  const [movementMode, setMovementMode] =
    useState<InventoryMovementMode>("add");
  const searchParams = useSearchParams();
  const router = useRouter();
  const viewValue = searchParams.get("view");
  const view: InventoryView =
    viewValue === "movements" || viewValue === "lots" ? viewValue : "stock";
  const [text, setText] = useState("");
  const search = useDebouncedValue(text.trim()) || undefined;
  const [stock, setStock] = useState<InventoryLevelsQuery["stock"]>();
  const [sort, setSort] = useState<InventoryLevelsQuery["sort"]>();
  const [direction, setDirection] = useState<"asc" | "desc">("asc");
  const [expiry, setExpiry] = useState<InventoryLevelsQuery["expiry"]>(
    windows.find((w) => w === searchParams.get("expiry")),
  );
  const [type, setType] = useState<InventoryMovementType>();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  const variantId = searchParams.get("variantId") || undefined;
  const levels = useInfiniteInventoryLevels(
    {
      limit: 100,
      search,
      stock,
      expiry,
      sort,
      direction: sort ? direction : undefined,
    },
    view === "stock",
  );
  const movements = useInfiniteInventoryMovements(
    { limit: 50, search, type, from: from || undefined, to: to || undefined },
    view === "movements",
  );
  const lots = useInventoryLots(
    { limit: 100, offset, search, variantId, expiry, summary: true },
    view === "lots",
  );
  const [action, setAction] = useState<LotAction | null>(null);
  const [sheet, setSheet] = useState<InventoryLot | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const rows = lots.data?.data ?? [];
  const checked = rows.filter((row) => selected.includes(row.id));
  const [first, ...others] = checked;
  const [notice, setNotice] = useState("");
  function openAction(next: LotAction) {
    setNotice("");
    setAction(next);
  }
  function chooseExpiry(value: InventoryLevelsQuery["expiry"]) {
    setExpiry(value);
    setOffset(0);
    setSelected([]);
    setNotice("");
  }
  function windowLabel(value: (typeof windows)[number]) {
    return value === "expired"
      ? t("expired")
      : value === "undated"
        ? t("noExpiry")
        : t("within", { days: value });
  }
  const views: readonly InventoryView[] = ["stock", "lots"];
  const active =
    view === "stock" ? levels : view === "movements" ? movements : lots;
  const empty =
    view === "lots"
      ? lots.data?.data.length === 0
      : view === "stock"
        ? levels.data?.pages[0]?.data.length === 0
        : movements.data?.pages[0]?.data.length === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          canWriteInventory ? (
            <>
              <Button
                type="button"
                onClick={() => {
                  setMovementMode("add");
                  setMovementPanelOpen(true);
                }}
              >
                <Plus aria-hidden="true" />
                {t("movementPanel.add")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setMovementMode("remove");
                  setMovementPanelOpen(true);
                }}
              >
                <Minus aria-hidden="true" />
                {t("movementPanel.remove")}
              </Button>
            </>
          ) : null
        }
      />
      {canWriteInventory ? (
        <InventoryMovementPanel
          open={movementPanelOpen}
          mode={movementMode}
          onClose={() => setMovementPanelOpen(false)}
        />
      ) : null}
      <nav
        aria-label={t("viewsLabel")}
        className="flex flex-wrap gap-1 border-b border-border"
      >
        {canWriteInventory && (
          <Link
            href="/inventory/counts"
            className="rounded-t-md px-4 py-3 text-sm font-medium hover:bg-accent"
          >
            {locale === "pl" ? "Inwentaryzacja" : "Stocktake"}
          </Link>
        )}
        {views.map((item) => (
          <Link
            key={item}
            href={item === "stock" ? "/inventory" : `/inventory?view=${item}`}
            aria-current={view === item ? "page" : undefined}
            className={`rounded-t-md border-b-2 px-4 py-3 text-sm ${view === item ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t(item)}
          </Link>
        ))}
        {canWriteInventory ? (
          <Link
            href="/deliveries"
            className="mb-2 inline-flex h-9 items-center rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
          >
            {t("deliveries")}
          </Link>
        ) : null}
        <Link
          href="/inventory?view=movements"
          aria-current={view === "movements" ? "page" : undefined}
          className={`ml-auto rounded-t-md border-b-2 px-4 py-3 text-sm ${view === "movements" ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground"}`}
        >
          {t("movements")}
        </Link>
      </nav>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          maxLength={120}
          className={field + " min-w-56 flex-1"}
          aria-label={t("search")}
          placeholder={t("search")}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOffset(0);
            setSelected([]);
            setNotice("");
          }}
        />
        {view === "stock" && (
          <select
            className={field}
            aria-label={t("allStock")}
            value={stock ?? ""}
            onChange={(e) =>
              setStock(
                e.target.value === "low" || e.target.value === "empty"
                  ? e.target.value
                  : undefined,
              )
            }
          >
            <option value="">{t("allStock")}</option>
            <option value="low">{t("low")}</option>
            <option value="empty">{t("empty")}</option>
          </select>
        )}
        {view !== "movements" ? (
          <select
            className={field}
            aria-label={t("allDates")}
            value={expiry ?? ""}
            onChange={(e) =>
              chooseExpiry(windows.find((w) => w === e.target.value))
            }
          >
            <option value="">{t("allDates")}</option>
            {windows.map((w) => (
              <option key={w} value={w}>
                {windowLabel(w)}
              </option>
            ))}
          </select>
        ) : (
          <>
            <select
              className={field}
              aria-label={t("allTypes")}
              value={type ?? ""}
              onChange={(e) =>
                setType(
                  Object.values(InventoryMovementType).find(
                    (v) => v === e.target.value,
                  ),
                )
              }
            >
              <option value="">{t("allTypes")}</option>
              {Object.values(InventoryMovementType).map((v) => (
                <option key={v} value={v}>
                  {t(`movementTypes.${v}`)}
                </option>
              ))}
            </select>
            <label className="text-sm">
              {t("from")}{" "}
              <input
                className={field}
                type="date"
                value={from}
                max={to || undefined}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label className="text-sm">
              {t("to")}{" "}
              <input
                className={field}
                type="date"
                value={to}
                min={from || undefined}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </>
        )}
        {view === "lots" && variantId && (
          <Link
            className="text-sm text-primary underline"
            href="/inventory?view=lots"
          >
            {t("allProducts")}
          </Link>
        )}
      </div>
      {view === "lots" && lots.data?.totals && (
        <section
          aria-label={t("lots")}
          className="grid grid-cols-2 gap-3 lg:grid-cols-5"
        >
          {cards.map(([w, key]) => (
            <button
              key={key}
              type="button"
              onClick={() => chooseExpiry(expiry === w ? undefined : w)}
              aria-pressed={expiry === w}
              className="rounded-lg border bg-card p-4 text-left text-sm hover:bg-accent aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"
            >
              {windowLabel(w)}
              <span
                className={`mt-2 block text-xl font-semibold tabular-nums ${w === "expired" ? "text-destructive" : w === "7" ? "text-amber-700 dark:text-amber-400" : ""}`}
              >
                {t("units", { count: lots.data.totals?.[key] ?? 0 })}
              </span>
            </button>
          ))}
        </section>
      )}
      {!active.error && empty && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("noResults")}
        </p>
      )}

      {view === "stock" ? (
        levels.isLoading ? (
          <QueryLoadingCard loadingLabel={t("loading")} />
        ) : levels.error ? (
          <QueryErrorCard
            title={t("loadError")}
            error={levels.error}
            onRetry={() => void levels.refetch()}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map(([key, label]) => (
                  <TableHead
                    key={key}
                    className={key === "productName" ? "" : "text-right"}
                    aria-sort={
                      sort === key
                        ? direction === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      className="py-2 hover:text-primary"
                      onClick={() => {
                        setSort(key);
                        setDirection(
                          sort === key && direction === "asc" ? "desc" : "asc",
                        );
                      }}
                    >
                      {t(label)}{" "}
                      <span aria-hidden>
                        {sort === key ? (direction === "asc" ? "↑" : "↓") : "↕"}
                      </span>
                    </button>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(levels.data?.pages.flatMap((page) => page.data) ?? []).map(
                (row) => (
                  <TableRow
                    key={row.variantId}
                    className="cursor-pointer transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    tabIndex={0}
                    aria-label={`${row.productName}${row.variantName ? ` · ${row.variantName}` : ""}`}
                    onClick={(event) => {
                      if (isInteractiveEventTarget(event)) return;
                      router.push(
                        `/products/${row.productId}?variantId=${row.variantId}`,
                      );
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.target === event.currentTarget &&
                        (event.key === "Enter" || event.key === " ")
                      ) {
                        event.preventDefault();
                        router.push(
                          `/products/${row.productId}?variantId=${row.variantId}`,
                        );
                      }
                    }}
                  >
                    <TableCell>
                      <Link
                        className="font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        href={`/products/${row.productId}?variantId=${row.variantId}`}
                      >
                        {row.productName}
                        {row.variantName ? ` · ${row.variantName}` : ""}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.soldLast30Days}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.onHand}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.reserved}
                    </TableCell>
                    <TableCell className="text-right">
                      <MinimumStockCell row={row} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.expiring30 ? (
                        <Link
                          className="font-medium text-primary underline"
                          href={`/inventory?view=lots&variantId=${row.variantId}&expiry=30`}
                        >
                          {t("units", { count: row.expiring30 })}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ),
              )}
            </TableBody>
          </Table>
        )
      ) : null}
      {view === "stock" && levels.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          disabled={levels.isFetchingNextPage}
          onClick={() => void levels.fetchNextPage()}
        >
          {levels.isFetchingNextPage
            ? tTable("loadingMore")
            : tTable("loadMore")}
        </Button>
      ) : null}

      {view === "movements" ? (
        movements.isLoading ? (
          <QueryLoadingCard loadingLabel={t("loading")} />
        ) : movements.error ? (
          <QueryErrorCard
            title={t("loadError")}
            error={movements.error}
            onRetry={() => void movements.refetch()}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("date")}</TableHead>
                <TableHead>{t("type")}</TableHead>
                <TableHead>{t("variant")}</TableHead>
                <TableHead className="text-right">{t("change")}</TableHead>
                <TableHead>{t("reason")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(movements.data?.pages.flatMap((page) => page.data) ?? []).map(
                (row) => (
                  <TableRow
                    key={row.id}
                    className={
                      row.productId
                        ? "transition-colors hover:bg-accent/40"
                        : undefined
                    }
                  >
                    <TableCell className="whitespace-nowrap">
                      {formatTimestamp(row.createdAt, locale)}
                    </TableCell>
                    <TableCell>{t(`movementTypes.${row.type}`)}</TableCell>
                    <TableCell>
                      {row.productId ? (
                        <Link
                          className="font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          href={`/products/${row.productId}?variantId=${row.variantId}`}
                        >
                          {row.productName ?? row.sku ?? t("unknownProduct")}
                        </Link>
                      ) : (
                        (row.productName ?? row.sku ?? t("unknownProduct"))
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.deltaOnHand > 0
                        ? `+${row.deltaOnHand}`
                        : row.deltaOnHand}
                    </TableCell>
                    <TableCell>
                      {row.referenceType === "ORDER" && row.referenceId ? (
                        <Link
                          className="font-medium text-primary underline-offset-4 hover:underline"
                          href={`/orders/${encodeURIComponent(row.referenceId)}`}
                        >
                          {row.reason || t("orderReference")}
                        </Link>
                      ) : (
                        (row.reason ?? "—")
                      )}
                    </TableCell>
                  </TableRow>
                ),
              )}
            </TableBody>
          </Table>
        )
      ) : null}
      {view === "movements" && movements.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          disabled={movements.isFetchingNextPage}
          onClick={() => void movements.fetchNextPage()}
        >
          {movements.isFetchingNextPage
            ? tTable("loadingMore")
            : tTable("loadMore")}
        </Button>
      ) : null}

      {view === "lots" && canWriteInventory && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              disabled={!rows.length}
              checked={rows.length > 0 && checked.length === rows.length}
              onChange={(e) =>
                setSelected(e.target.checked ? rows.map((row) => row.id) : [])
              }
            />
            {t("selectPage")}
          </label>
          <Button
            variant="outline"
            disabled={!first}
            onClick={() => {
              if (first) openAction({ mode: "date", lot: first, others });
            }}
          >
            {t("bulkDate", { count: checked.length })}
          </Button>
          {notice && (
            <p role="status" className="text-sm">
              {notice}
            </p>
          )}
        </div>
      )}
      {sheet && (
        <LotSheet
          lot={sheet}
          canWrite={canWriteInventory}
          close={() => setSheet(null)}
          open={openAction}
        />
      )}
      {action && canWriteInventory && (
        <LotDialog
          action={action}
          close={() => setAction(null)}
          done={() => {
            setAction(null);
            setSelected([]);
            setNotice(t("savedLot"));
            if (rows.length <= checked.length || rows.length === 1)
              setOffset(0);
          }}
        />
      )}
      {view === "lots" ? (
        lots.isLoading ? (
          <QueryLoadingCard loadingLabel={t("loading")} />
        ) : lots.error ? (
          <QueryErrorCard
            title={t("loadError")}
            error={lots.error}
            onRetry={() => void lots.refetch()}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("variant")}</TableHead>
                <TableHead>{t("lot")}</TableHead>
                <TableHead>{t("received")}</TableHead>
                <TableHead>{t("expiry")}</TableHead>
                <TableHead>{t("daysLeft")}</TableHead>
                <TableHead className="text-right">{t("remaining")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(lots.data?.data ?? []).map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {canWriteInventory && (
                        <input
                          className="size-4"
                          type="checkbox"
                          aria-label={t("selectLot", {
                            lot: row.id.slice(-8).toUpperCase(),
                          })}
                          checked={selected.includes(row.id)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked
                                ? [...selected, row.id]
                                : selected.filter((id) => id !== row.id),
                            )
                          }
                        />
                      )}
                      <button
                        className="max-w-xs whitespace-normal text-left font-medium text-primary underline-offset-4 hover:underline"
                        onClick={() => setSheet(row)}
                      >
                        {row.productName}
                        {row.variantName && ` · ${row.variantName}`}
                      </button>
                    </div>
                    <div className="text-muted-foreground">{row.sku}</div>
                    {canWriteInventory && (
                      <div className="mt-1 max-w-xs">
                        <LotButtons lot={row} open={openAction} />
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <div title={row.id}>#{row.id.slice(-8).toUpperCase()}</div>
                    {canWriteInventory && row.deliveryId ? (
                      <Link
                        className="text-primary underline"
                        href={`/deliveries/${row.deliveryId}`}
                      >
                        {row.deliveryNumber ?? t("deliveries")}
                      </Link>
                    ) : (
                      (row.deliveryNumber ?? t("unlinkedLot"))
                    )}
                  </TableCell>
                  <TableCell>
                    {formatTimestamp(row.receivedAt, locale)}
                  </TableCell>
                  <TableCell>
                    {row.expiresAt
                      ? formatIsoCalendarDate(row.expiresAt, locale)
                      : t("noExpiry")}
                  </TableCell>
                  <TableCell>
                    {row.daysLeft == null ? (
                      "—"
                    ) : (
                      <span
                        className={
                          row.daysLeft < 0
                            ? "font-semibold text-destructive"
                            : row.daysLeft <= 30
                              ? "font-medium text-amber-700 dark:text-amber-400"
                              : "text-muted-foreground"
                        }
                      >
                        {row.daysLeft < 0 ? t("expired") : row.daysLeft}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.remainingQuantity}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )
      ) : null}
      {view === "lots" && (offset > 0 || lots.data?.hasMore) && (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={!offset}
            onClick={() => {
              setSelected([]);
              setOffset(offset - 100);
            }}
          >
            {t("previous")}
          </Button>
          <Button
            variant="outline"
            disabled={!lots.data?.hasMore}
            onClick={() => {
              setSelected([]);
              setOffset(offset + 100);
            }}
          >
            {t("next")}
          </Button>
        </div>
      )}
    </div>
  );
}
