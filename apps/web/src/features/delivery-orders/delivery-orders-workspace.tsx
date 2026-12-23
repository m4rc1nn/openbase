"use client";

import { Fragment, useMemo, useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  Plus,
  Search,
  Printer,
  PackageCheck,
  Trash2,
} from "lucide-react";
import { flushSync } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import {
  ProductStatus,
  ProductVariantKind,
  type DeliveryOrder,
  type ProductVariant,
} from "@openbase/contracts";
import { PageHeader } from "@/components/openbase/page-header";
import { useAuth } from "@/components/layout/auth-context";
import {
  QueryErrorCard,
  QueryLoadingCard,
} from "@/components/openbase/query-state-cards";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  useCreateProductMutation,
  useInfiniteProducts,
} from "@/hooks/use-catalog-queries";
import {
  createDeliveryOrder,
  listDeliveryOrders,
  receiveDeliveryOrder,
} from "@/lib/api/delivery-orders";
import { queryKeys } from "@/lib/query-keys";

interface DraftLine {
  variant: ProductVariant;
  title: string;
  quantity: number;
}

function itemTitle(product: string, variant: string) {
  return product === variant ? product : `${product} · ${variant}`;
}
export function DeliveryOrdersWorkspace() {
  const t = useTranslations("deliveryOrders");
  const locale = useLocale();
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const [printOrder, setPrintOrder] = useState<DeliveryOrder | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const toast = useToast();
  const { user } = useAuth();
  const canWrite = user?.scopes.includes("inventory:write");
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const orders = useQuery({
    queryKey: ["deliveryOrders"],
    queryFn: ({ signal }) => listDeliveryOrders(signal),
  });
  const productsQuery = useInfiniteProducts(
    {
      limit: 100,
      search: search.trim().length >= 2 ? search.trim() : undefined,
      kind: ProductVariantKind.STANDARD,
      status: ProductStatus.ACTIVE,
    },
    open && search.trim().length >= 2,
  );
  const createProduct = useCreateProductMutation();
  const canCreateProduct = Boolean(user?.scopes.includes("products:write"));
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [supplier, setSupplier] = useState("");
  const [expectedAt, setExpectedAt] = useState("");
  const allVariants = useMemo(
    () =>
      (productsQuery.data?.pages ?? [])
        .flatMap((page) => page.data)
        .flatMap((product) =>
          product.variants
            .filter((variant) => variant.kind === "STANDARD")
            .map((variant) => ({ variant, productName: product.name })),
        ),
    [productsQuery.data],
  );

  const validLines =
    lines.length > 0 &&
    lines.length <= 200 &&
    lines.every(
      (line) =>
        Number.isSafeInteger(line.quantity) &&
        line.quantity >= 1 &&
        line.quantity <= 2147483647,
    );
  const pending = saving || createProduct.isPending;
  function addLine(variant: ProductVariant, title: string) {
    setLines((current) =>
      current.some((line) => line.variant.id === variant.id)
        ? current
        : [...current, { variant, title, quantity: 1 }],
    );
    setSearch("");
  }
  async function saveOrder() {
    if (pending || !validLines) return;
    setSaving(true);
    try {
      const result = await createDeliveryOrder({
        supplierName: supplier || null,
        expectedAt: expectedAt ? new Date(expectedAt).toISOString() : null,
        items: lines.map((line) => ({
          variantId: line.variant.id,
          quantity: line.quantity,
        })),
      });
      await client.invalidateQueries({ queryKey: ["deliveryOrders"] });
      setExpanded(result.id);
      setOpen(false);
      setNewName(null);
      setSearch("");
      setLines([]);
      setSupplier("");
      setExpectedAt("");
      toast.success(t("saved"));
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function quickAddProduct() {
    const name = newName?.trim();
    if (!name) return;
    const sku = `UZ-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    try {
      const product = await createProduct.mutateAsync({
        name,
        variants: [{ name, sku, priceGross: 0 }],
      });
      const variant = product.variants[0];
      if (variant) addLine(variant, name);
      setNewName(null);
      toast.success(t("productCreated"));
    } catch {
      toast.error(t("productCreateFailed"));
    }
  }

  return (
    <>
      {printOrder && (
        <article className="delivery-print hidden print:block">
          <h1>
            {t("documentTitle")} {printOrder.number}
          </h1>
          <p>
            {t("supplier")} · {printOrder.supplierName || t("supplierNotSet")}
          </p>
          <p>
            {t("createdAt")} · {date.format(new Date(printOrder.createdAt))}
          </p>
          <p>
            {t("expectedAt")} ·{" "}
            {printOrder.expectedAt
              ? date.format(new Date(printOrder.expectedAt))
              : "—"}
          </p>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>{t("product")}</th>
                <th>SKU</th>
                <th>{t("quantity")}</th>
              </tr>
            </thead>
            <tbody>
              {printOrder.items.map((item, i) => (
                <tr key={item.id}>
                  <td>{i + 1}</td>
                  <td>{itemTitle(item.productName, item.variantName)}</td>
                  <td>{item.sku}</td>
                  <td>{item.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            {t("totalUnits", {
              count: printOrder.items.reduce(
                (sum, item) => sum + item.quantity,
                0,
              ),
            })}
          </p>
          {printOrder.notes && <p>{printOrder.notes}</p>}
        </article>
      )}
      <div className="space-y-6 print:hidden">
        <PageHeader
          title={t("title")}
          description={t("description")}
          actions={
            canWrite && (
              <Dialog
                open={open}
                onOpenChange={(value) => {
                  if (!pending) setOpen(value);
                }}
              >
                <DialogTrigger render={<Button />}>
                  <Plus aria-hidden="true" />
                  {t("newOrder")}
                </DialogTrigger>
                <DialogContent
                  showCloseButton={!pending}
                  className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-3xl"
                >
                  <DialogHeader>
                    <DialogTitle>{t("newOrder")}</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="space-y-1 text-sm">
                        {t("supplier")}
                        <Input
                          maxLength={200}
                          disabled={pending}
                          value={supplier}
                          onChange={(event) => setSupplier(event.target.value)}
                        />
                      </label>
                      <label className="space-y-1 text-sm">
                        {t("expectedAt")}
                        <Input
                          type="date"
                          disabled={pending}
                          value={expectedAt}
                          onChange={(event) =>
                            setExpectedAt(event.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <Search
                          aria-hidden="true"
                          className="absolute left-3 top-3 size-4 text-muted-foreground"
                        />
                        <Input
                          className="pl-9"
                          aria-label={t("searchProducts")}
                          maxLength={120}
                          disabled={pending}
                          placeholder={t("searchProducts")}
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                        />
                      </div>
                      {canCreateProduct ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={pending || lines.length >= 200}
                          onClick={() => setNewName(search.trim())}
                        >
                          <Plus aria-hidden="true" />
                          {t("quickAddProduct")}
                        </Button>
                      ) : null}
                    </div>
                    {newName !== null ? (
                      <div className="space-y-2 rounded-lg border p-3">
                        <label className="block text-sm">
                          {t("quickProductPrompt")}
                          <Input
                            maxLength={255}
                            value={newName}
                            disabled={pending}
                            onChange={(event) => setNewName(event.target.value)}
                          />
                        </label>
                        <p className="text-sm text-muted-foreground">
                          {t("createHint")}
                        </p>
                        <div className="flex justify-end gap-2">
                          <Button
                            disabled={pending}
                            variant="ghost"
                            onClick={() => setNewName(null)}
                          >
                            {t("cancel")}
                          </Button>
                          <Button
                            disabled={
                              pending || !newName.trim() || lines.length >= 200
                            }
                            onClick={() => void quickAddProduct()}
                          >
                            {t("createAndAdd")}
                          </Button>
                        </div>
                      </div>
                    ) : search.trim().length < 2 ? (
                      <p className="text-sm text-muted-foreground">
                        {t("searchHint")}
                      </p>
                    ) : productsQuery.isFetching ? (
                      <p role="status">{t("searching")}</p>
                    ) : productsQuery.isError ? (
                      <p role="alert">{t("searchFailed")}</p>
                    ) : allVariants.length === 0 ? (
                      <p role="status">{t("noMatchingProducts")}</p>
                    ) : (
                      <div className="max-h-52 divide-y overflow-auto rounded-lg border">
                        {allVariants.map(({ variant, productName }) => {
                          const title = itemTitle(productName, variant.name);
                          const added = lines.some(
                            (line) => line.variant.id === variant.id,
                          );
                          return (
                            <div
                              key={variant.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                            >
                              <div>
                                <p>{title}</p>
                                <p className="text-xs text-muted-foreground">
                                  {variant.sku}
                                </p>
                              </div>
                              <Button
                                disabled={
                                  pending || added || lines.length >= 200
                                }
                                size="sm"
                                variant="outline"
                                onClick={() => addLine(variant, title)}
                              >
                                {added ? t("added") : t("add")}
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {lines.length > 0 && (
                      <div className="space-y-2 border-t pt-3">
                        <h3 className="font-semibold">
                          {t("items")} ({lines.length})
                        </h3>
                        {lines.map(({ variant, quantity, title }) => (
                          <div
                            key={variant.id}
                            className="flex items-center gap-3"
                          >
                            <div className="min-w-0 flex-1 text-sm">
                              <p className="break-words font-medium">{title}</p>
                              <span className="text-muted-foreground">
                                {variant.sku}
                              </span>
                            </div>
                            <label className="w-32 text-xs">
                              {t("quantity")}
                              <Input
                                type="number"
                                min={1}
                                max={2147483647}
                                step={1}
                                inputMode="numeric"
                                disabled={pending}
                                value={quantity || ""}
                                aria-label={`${title} · ${t("quantity")}`}
                                onChange={(event) => {
                                  const value = Number(event.target.value);
                                  setLines((current) =>
                                    current.map((line) =>
                                      line.variant.id === variant.id
                                        ? { ...line, quantity: value }
                                        : line,
                                    ),
                                  );
                                }}
                              />
                            </label>
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={t("remove", { product: title })}
                              disabled={pending}
                              onClick={() =>
                                setLines((current) =>
                                  current.filter(
                                    (line) => line.variant.id !== variant.id,
                                  ),
                                )
                              }
                            >
                              <Trash2 aria-hidden="true" />
                            </Button>
                          </div>
                        ))}
                        {!validLines && (
                          <p role="alert" className="text-sm text-destructive">
                            {t("invalidQuantity")}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className="mr-auto text-sm font-medium">
                        {t("totalUnits", {
                          count: lines.reduce(
                            (sum, line) => sum + line.quantity,
                            0,
                          ),
                        })}
                      </span>
                      <Button
                        variant="outline"
                        disabled={pending}
                        onClick={() => {
                          setOpen(false);
                          setLines([]);
                          setSupplier("");
                          setExpectedAt("");
                          setSearch("");
                          setNewName(null);
                        }}
                      >
                        {t("cancel")}
                      </Button>
                      <Button
                        disabled={!validLines || pending || newName !== null}
                        onClick={() => void saveOrder()}
                      >
                        {saving ? t("saving") : t("saveOrder")}
                      </Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            )
          }
        />
        {orders.isPending ? (
          <QueryLoadingCard loadingLabel={t("loading")} />
        ) : orders.isError ? (
          <QueryErrorCard
            title={t("loadError")}
            error={orders.error}
            onRetry={() => void orders.refetch()}
          />
        ) : orders.data?.data.length ? (
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("orderNumber")}</TableHead>
                      <TableHead>{t("supplier")}</TableHead>
                      <TableHead>{t("expectedAt")}</TableHead>
                      <TableHead>{t("progress")}</TableHead>
                      <TableHead className="text-right">
                        {t("actions")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.data.data.map((order) => {
                      const total = order.items.reduce(
                        (sum, item) => sum + item.quantity,
                        0,
                      );
                      const received = order.items.reduce(
                        (sum, item) => sum + item.receivedQuantity,
                        0,
                      );
                      const active = expanded === order.id;
                      return (
                        <Fragment key={order.id}>
                          <TableRow>
                            <TableCell>
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                                aria-expanded={active}
                                onClick={() =>
                                  setExpanded(active ? null : order.id)
                                }
                              >
                                <ChevronDown
                                  aria-hidden="true"
                                  className={
                                    active ? "size-4 rotate-180" : "size-4"
                                  }
                                />
                                {order.number}
                              </button>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {date.format(new Date(order.createdAt))}
                              </p>
                            </TableCell>
                            <TableCell className="max-w-48 whitespace-normal break-words">
                              {order.supplierName || t("supplierNotSet")}
                            </TableCell>
                            <TableCell>
                              {order.expectedAt
                                ? date.format(new Date(order.expectedAt))
                                : "—"}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {received} / {total}
                              <div className="mt-1 h-1.5 w-24 rounded bg-muted">
                                <div
                                  className="h-full rounded bg-emerald-600"
                                  style={{
                                    width: total
                                      ? `${(received / total) * 100}%`
                                      : "0%",
                                  }}
                                />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    flushSync(() => setPrintOrder(order));
                                    window.print();
                                    setPrintOrder(null);
                                  }}
                                >
                                  <Printer aria-hidden="true" />
                                  {t("print")}
                                </Button>
                                {order.status === "RECEIVED" ? (
                                  <Badge>{t("fullyReceived")}</Badge>
                                ) : canWrite ? (
                                  <ReceiveOrderDialog
                                    order={order}
                                    onReceived={() => {
                                      void orders.refetch();
                                      for (const key of [
                                        queryKeys.inventory.all(),
                                        queryKeys.products.all(),
                                        queryKeys.deliveries.all(),
                                      ])
                                        void client.invalidateQueries({
                                          queryKey: key,
                                        });
                                    }}
                                  />
                                ) : null}
                              </div>
                            </TableCell>
                          </TableRow>
                          {active && (
                            <TableRow>
                              <TableCell
                                colSpan={5}
                                className="bg-muted/25 px-6 py-3"
                              >
                                {order.items.map((item) => (
                                  <div
                                    key={item.id}
                                    className="flex flex-wrap justify-between gap-2 py-1"
                                  >
                                    <span className="whitespace-normal">
                                      {itemTitle(
                                        item.productName,
                                        item.variantName,
                                      )}{" "}
                                      · {item.sku}
                                    </span>
                                    <span className="tabular-nums">
                                      {t("receivedProgress", {
                                        received: item.receivedQuantity,
                                        total: item.quantity,
                                      })}
                                    </span>
                                  </div>
                                ))}
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground">
              {t("empty")}
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}

function ReceiveOrderDialog({
  order,
  onReceived,
}: {
  order: DeliveryOrder;
  onReceived: () => void;
}) {
  const t = useTranslations("deliveryOrders");
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [expiryDates, setExpiryDates] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const remainingItems = order.items.filter(
    (item) => item.remainingQuantity > 0,
  );

  const lastAttempt = useRef<{ signature: string; key: string } | null>(null);
  const items = remainingItems
    .map((item) => ({
      deliveryOrderItemId: item.id,
      variantId: item.variantId,
      quantity: quantities[item.id] ?? 0,
      expiresAt: expiryDates[item.id] || null,
    }))
    .filter((item) => item.quantity > 0);
  const invalid = remainingItems.some((item) => {
    const amount = quantities[item.id] ?? 0;
    return (
      !Number.isInteger(amount) || amount < 0 || amount > item.remainingQuantity
    );
  });
  async function submit() {
    if (pending || invalid || !items.length) return;
    const signature = JSON.stringify(items);
    const key =
      lastAttempt.current?.signature === signature
        ? lastAttempt.current.key
        : crypto.randomUUID();
    lastAttempt.current = { signature, key };
    setPending(true);
    try {
      await receiveDeliveryOrder(order.id, { items }, key);
      lastAttempt.current = null;
      toast.success(t("receiveSuccess"));
      setOpen(false);
      onReceived();
    } catch {
      toast.error(t("receiveFailed"));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (pending) return;
        if (nextOpen) {
          setQuantities({});
          setExpiryDates({});
        }
        setOpen(nextOpen);
      }}
    >
      {remainingItems.length ? (
        <DialogTrigger render={<Button size="sm" />}>
          <PackageCheck aria-hidden="true" />
          {t("receiveAction")}
        </DialogTrigger>
      ) : (
        <Badge>{t("fullyReceived")}</Badge>
      )}
      <DialogContent
        showCloseButton={!pending}
        className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>
            {t("receiveTitle", { number: order.number })}
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t("receiveHint")}</p>
        <Button
          type="button"
          className="justify-self-start"
          variant="outline"
          disabled={pending}
          onClick={() =>
            setQuantities(
              Object.fromEntries(
                remainingItems.map((item) => [item.id, item.remainingQuantity]),
              ),
            )
          }
        >
          {t("fillAll")}
        </Button>
        <div className="space-y-3">
          {remainingItems.map((item) => (
            <div
              key={item.id}
              className="grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_8rem_12rem]"
            >
              <div className="min-w-0">
                <p className="font-medium">
                  {itemTitle(item.productName, item.variantName)}
                </p>
                <p className="text-sm">
                  {t("receivedProgress", {
                    received: item.receivedQuantity,
                    total: item.quantity,
                  })}
                </p>
                <p className="text-sm text-muted-foreground">
                  {item.sku} ·{" "}
                  {t("remaining", { count: item.remainingQuantity })}
                </p>
              </div>
              <label className="space-y-1 text-sm">
                {t("receiveQuantity")}
                <Input
                  type="number"
                  min="0"
                  max={item.remainingQuantity}
                  step="1"
                  disabled={pending}
                  placeholder="0"
                  aria-label={`${item.sku} · ${t("receiveQuantity")}`}
                  value={quantities[item.id] ?? ""}
                  onChange={(event) =>
                    setQuantities((current) => ({
                      ...current,
                      [item.id]: Number(event.target.value),
                    }))
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                {t("expiryDate")}
                <Input
                  type="date"
                  disabled={pending}
                  aria-label={`${item.sku} · ${t("expiryDate")}`}
                  value={expiryDates[item.id] ?? ""}
                  onChange={(event) =>
                    setExpiryDates((current) => ({
                      ...current,
                      [item.id]: event.target.value,
                    }))
                  }
                />
              </label>
            </div>
          ))}
        </div>
        {invalid && (
          <p role="alert" className="text-sm text-destructive">
            {t("invalidReceipt")}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-sm font-medium">
            {t("receiveTotal", {
              count: items.reduce((sum, line) => sum + line.quantity, 0),
            })}
          </span>
          <Button
            disabled={pending}
            variant="outline"
            onClick={() => setOpen(false)}
          >
            {t("cancel")}
          </Button>
          <Button
            disabled={pending || invalid || !items.length}
            onClick={() => void submit()}
          >
            {pending ? t("receiving") : t("confirmReceive")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
