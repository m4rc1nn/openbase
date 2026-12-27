"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  extractOrderOperationalSignals,
  OrderStatus,
  resolveCodAmountDue,
  type OrderSummary,
} from "@openbase/contracts";
import {
  Clock,
  FileText,
  MessageSquare,
  Package,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  mapOrderStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getOrderDetail, listOrders } from "@/lib/api";
import { isApiProblemError } from "@/lib/api/errors";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { prefetchOrderDetail, useHoverIntent } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { isUuidString, mergePackableOrders } from "./packing-state";
import { usePackableOrdersQuery } from "./use-packing-queries";

export interface PackingQueueProps {
  readonly selectedOrderId: string | null;
  readonly onSelectOrder: (orderId: string) => void;
}

interface PackingQueueItemButtonProps {
  readonly isSelected: boolean;
  readonly onSelect: () => void;
  readonly onPrefetch: () => void;
  readonly children: ReactNode;
}

function PackingQueueItemButton({
  isSelected,
  onSelect,
  onPrefetch,
  children,
}: PackingQueueItemButtonProps) {
  const hoverHandlers = useHoverIntent(isSelected ? undefined : onPrefetch);

  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={hoverHandlers.onMouseEnter}
      onMouseLeave={hoverHandlers.onMouseLeave}
      onFocus={hoverHandlers.onFocus}
      aria-pressed={isSelected}
      className={cn(
        "w-full rounded-lg border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        isSelected
          ? "border-primary bg-accent/60"
          : "bg-card hover:bg-muted/50",
      )}
    >
      {children}
    </button>
  );
}

export function PackingQueue({
  selectedOrderId,
  onSelectOrder,
}: PackingQueueProps) {
  const tPacking = useTranslations("packing");
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const [lookupInput, setLookupInput] = useState("");
  const [activeSearchTerm, setActiveSearchTerm] = useState<string | undefined>(
    undefined,
  );
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);
  const [lookupNotFoundQuery, setLookupNotFoundQuery] = useState<string | null>(
    null,
  );
  const [lookupNoticeOrder, setLookupNoticeOrder] =
    useState<OrderSummary | null>(null);
  const [lookupError, setLookupError] = useState<Error | null>(null);
  const [renderedAtMs] = useState(() => Date.now());

  const queueQuery = usePackableOrdersQuery(activeSearchTerm);

  const handleLookupSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = lookupInput.trim();

    setLookupNotFoundQuery(null);
    setLookupNoticeOrder(null);
    setLookupError(null);

    if (query.length === 0) {
      setActiveSearchTerm(undefined);
      return;
    }

    setIsLookingUp(true);
    try {
      if (isUuidString(query)) {
        try {
          const detail = await getOrderDetail(query);
          onSelectOrder(detail.order.id);
          if (
            detail.order.status !== OrderStatus.PAID &&
            detail.order.status !== OrderStatus.PACKED
          ) {
            setLookupNoticeOrder(detail.order);
          }
          return;
        } catch (err) {
          if (isApiProblemError(err) && err.status === 404) {
            setLookupNotFoundQuery(query);
            return;
          }
          setLookupError(
            err instanceof Error ? err : new Error("Order lookup failed."),
          );
          return;
        }
      }

      const [paidRes, packedRes] = await Promise.all([
        listOrders({ status: OrderStatus.PAID, search: query, limit: 20 }),
        listOrders({ status: OrderStatus.PACKED, search: query, limit: 20 }),
      ]);
      const matches = mergePackableOrders(paidRes.data, packedRes.data);

      setActiveSearchTerm(query);

      if (matches.length === 0) {
        const anyStatusRes = await listOrders({ search: query, limit: 5 });
        const exactAny = anyStatusRes.data.find(
          (item) => item.externalOrderId.toLowerCase() === query.toLowerCase(),
        );
        if (exactAny) {
          onSelectOrder(exactAny.id);
          setLookupNoticeOrder(exactAny);
        } else {
          setLookupNotFoundQuery(query);
        }
        return;
      }

      const exactMatch = matches.find(
        (item) => item.externalOrderId.toLowerCase() === query.toLowerCase(),
      );
      if (exactMatch) {
        onSelectOrder(exactMatch.id);
      } else if (matches.length === 1 && matches[0]) {
        onSelectOrder(matches[0].id);
      }
    } catch (err) {
      setLookupError(
        err instanceof Error ? err : new Error("Order lookup failed."),
      );
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleClearLookup = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    setLookupInput("");
    setActiveSearchTerm(undefined);
    setLookupNotFoundQuery(null);
    setLookupNoticeOrder(null);
    setLookupError(null);
  };

  const handleLookupChange = (nextValue: string) => {
    setLookupInput(nextValue);
    setLookupNotFoundQuery(null);
    setLookupNoticeOrder(null);
    setLookupError(null);
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    const trimmed = nextValue.trim();
    if (trimmed.length === 0) {
      setActiveSearchTerm(undefined);
      return;
    }
    debounceRef.current = setTimeout(() => {
      if (!isUuidString(trimmed)) {
        setActiveSearchTerm(trimmed);
      }
    }, 300);
  };

  return (
    <Card className="h-fit lg:flex lg:max-h-[calc(100vh-11rem)] lg:flex-col">
      <CardHeader className="shrink-0 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base">
            {tPacking("queue.heading")}
          </CardTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              void queueQuery.refetch();
            }}
            disabled={queueQuery.isFetching}
            aria-label={tPacking("queue.refresh")}
          >
            <RefreshCw
              aria-hidden="true"
              className={
                queueQuery.isFetching ? "size-3.5 animate-spin" : "size-3.5"
              }
            />
          </Button>
        </div>
        <CardDescription>{tPacking("queue.subtitle")}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 lg:flex-1 lg:overflow-y-auto">
        <search>
          <form onSubmit={handleLookupSubmit} className="space-y-2">
            <label
              htmlFor="packing-order-lookup"
              className="block text-xs font-medium text-foreground"
            >
              {tPacking("queue.lookupLabel")}
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id="packing-order-lookup"
                  name="orderLookup"
                  type="search"
                  value={lookupInput}
                  onChange={(event) => handleLookupChange(event.target.value)}
                  placeholder={tPacking("queue.lookupPlaceholder")}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="search"
                  className={lookupInput.length > 0 ? "pr-8 pl-8" : "pl-8"}
                />
                {lookupInput.length > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={tPacking("queue.lookupReset")}
                    onClick={handleClearLookup}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2"
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </Button>
                ) : null}
              </div>
              <Button type="submit" size="sm" disabled={isLookingUp}>
                {tPacking("queue.lookupButton")}
              </Button>
            </div>
            {(activeSearchTerm ||
              lookupNotFoundQuery ||
              lookupNoticeOrder ||
              lookupError) && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={handleClearLookup}
              >
                <X aria-hidden="true" className="size-3" />
                <span>{tPacking("queue.lookupReset")}</span>
              </Button>
            )}
          </form>
        </search>

        {isLookingUp ? (
          <p role="status" className="text-xs text-muted-foreground">
            {tPacking("queue.searching")}
          </p>
        ) : null}

        {lookupNotFoundQuery ? (
          <div
            role="status"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300"
          >
            <p className="font-medium">{tPacking("queue.notFoundTitle")}</p>
            <p className="mt-0.5">
              {tPacking("queue.notFoundDescription", {
                query: lookupNotFoundQuery,
              })}
            </p>
          </div>
        ) : null}

        {lookupNoticeOrder ? (
          <div
            role="status"
            className="rounded-lg border border-blue-500/40 bg-blue-500/10 p-3 text-xs text-blue-800 dark:text-blue-300"
          >
            {tPacking("queue.notPackableNotice", {
              externalOrderId: lookupNoticeOrder.externalOrderId,
              status: tOrders(`status.${lookupNoticeOrder.status}`),
            })}
          </div>
        ) : null}

        {lookupError ? <ProblemAlert error={lookupError} /> : null}

        {queueQuery.isPending ? (
          <div aria-busy="true" className="space-y-2">
            <span className="sr-only">{tPacking("queue.loading")}</span>
            <Skeleton className="h-16 w-full rounded-lg" />
            <Skeleton className="h-16 w-full rounded-lg" />
            <Skeleton className="h-16 w-full rounded-lg" />
          </div>
        ) : queueQuery.error ? (
          <ProblemAlert
            error={queueQuery.error}
            showIcon
            title={tPacking("queue.errorTitle")}
            action={
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  void queueQuery.refetch();
                }}
              >
                {tCommon("retry")}
              </Button>
            }
          />
        ) : queueQuery.orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-8 text-center">
            <Package
              aria-hidden="true"
              className="size-6 text-muted-foreground"
            />
            <p className="text-sm font-medium text-foreground">
              {tPacking("queue.emptyTitle")}
            </p>
            <p className="max-w-xs text-xs text-muted-foreground">
              {tPacking("queue.emptyDescription")}
            </p>
          </div>
        ) : (
          <ul className="space-y-2" aria-label={tPacking("queue.heading")}>
            {queueQuery.orders.map((order) => {
              const isSelected = order.id === selectedOrderId;
              const signals = extractOrderOperationalSignals(order);
              const dispatchDeadline =
                order.dispatchDeadline ?? signals.dispatchDeadline;
              const isOverdue =
                Boolean(dispatchDeadline) &&
                Date.parse(dispatchDeadline ?? "") < renderedAtMs;
              const deliveryMethod =
                order.deliveryMethod ?? signals.deliveryMethod;
              const hasInvoice =
                order.hasInvoiceRequest ?? signals.hasInvoiceRequest;
              const hasMessage =
                order.hasBuyerMessage ?? signals.hasBuyerMessage;
              const cod = resolveCodAmountDue(order);
              const stageLabel =
                order.status === OrderStatus.PAID
                  ? tPacking("queue.stageToPack")
                  : order.shipment?.hasLabel
                    ? tPacking("queue.stageLabelReady")
                    : tPacking("queue.stagePacked");

              return (
                <li key={order.id}>
                  <PackingQueueItemButton
                    isSelected={isSelected}
                    onSelect={() => {
                      setLookupNoticeOrder(null);
                      setLookupNotFoundQuery(null);
                      onSelectOrder(order.id);
                    }}
                    onPrefetch={() =>
                      prefetchOrderDetail(queryClient, order.id)
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-foreground">
                        {order.customerName || order.externalOrderId}
                      </span>
                      <StatusBadge
                        label={stageLabel}
                        tone={
                          order.shipment?.hasLabel
                            ? "success"
                            : mapOrderStatusTone(order.status)
                        }
                      />
                    </div>
                    {order.customerName ? (
                      <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {order.externalOrderId}
                      </div>
                    ) : null}
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="truncate">
                        {order.primaryItem?.name ?? order.customerEmail}
                      </span>
                      <span className="shrink-0 font-medium tabular-nums text-foreground">
                        {formatMoney(order.totalGross, order.currency, locale)}
                      </span>
                    </div>
                    {deliveryMethod ? (
                      <div className="mt-1 truncate text-xs text-muted-foreground">
                        {deliveryMethod}
                      </div>
                    ) : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      {dispatchDeadline ? (
                        <Badge
                          variant="outline"
                          className={
                            isOverdue
                              ? "gap-1 border-red-500/40 bg-red-500/10 px-1.5 py-0 text-xs text-red-700 dark:text-red-300"
                              : "gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 py-0 text-xs text-amber-800 dark:text-amber-300"
                          }
                        >
                          <Clock aria-hidden="true" className="size-3" />
                          <span>
                            {formatTimestamp(dispatchDeadline, locale)}
                          </span>
                        </Badge>
                      ) : null}
                      {cod.isCod && cod.status === "RESOLVED" ? (
                        <Badge
                          variant="outline"
                          className="border-amber-500/40 bg-amber-500/15 px-1.5 py-0 text-xs text-amber-900 dark:text-amber-200"
                        >
                          {tOrders("table.codAmountBadge", {
                            amount: formatMoney(
                              cod.amount,
                              cod.currency,
                              locale,
                            ),
                          })}
                        </Badge>
                      ) : null}
                      {hasInvoice ? (
                        <Badge
                          variant="outline"
                          className="gap-1 border-blue-500/30 bg-blue-500/10 px-1.5 py-0 text-xs text-blue-700 dark:text-blue-300"
                        >
                          <FileText aria-hidden="true" className="size-3" />
                          <span>{tOrders("table.invoiceBadge")}</span>
                        </Badge>
                      ) : null}
                      {hasMessage ? (
                        <Badge
                          variant="outline"
                          className="gap-1 border-amber-500/40 bg-amber-500/15 px-1.5 py-0 text-xs text-amber-900 dark:text-amber-200"
                        >
                          <MessageSquare
                            aria-hidden="true"
                            className="size-3"
                          />
                          <span>{tOrders("table.buyerMessageBadge")}</span>
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                      <span>
                        {formatTimestamp(
                          order.externalCreatedAt ?? order.createdAt,
                          locale,
                        )}
                      </span>
                      {isSelected ? (
                        <span className="font-medium text-primary">
                          {tPacking("queue.selectedBadge")}
                        </span>
                      ) : null}
                    </div>
                  </PackingQueueItemButton>
                </li>
              );
            })}
          </ul>
        )}
        {queueQuery.hasMore ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            disabled={queueQuery.isFetchingNextPage}
            onClick={() => {
              void queueQuery.loadMore();
            }}
          >
            {queueQuery.isFetchingNextPage
              ? tPacking("queue.loadingMore")
              : tPacking("queue.loadMore")}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
