"use client";
import { useState } from "react";
import Link from "next/link";
import { useLocale } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CountSheet,
  CountInput,
  CountLine,
  StockChoice,
} from "@openbase/contracts";
import { apiRequest } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  ProductPicker,
  useChoices,
  fieldStyle,
} from "@/features/inventory/product-picker";

type Draft = Pick<CountSheet, "scope" | "lines" | "revision"> &
  Partial<CountSheet>;
function blank(r: StockChoice): CountLine {
  return { ...r, count: null };
}
export default function Counts() {
  const locale = useLocale(),
    pl = locale === "pl";
  const client = useQueryClient();
  const catalog = useChoices();
  const path = "/v1/inventory/counts";
  const history = useQuery({
    queryKey: ["stocktakes"],
    queryFn: () => apiRequest<Omit<CountSheet, "lines">[]>(path),
  });
  const [sheet, setSheet] = useState<Draft>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, changeFilter] = useState("");
  const [page, setPage] = useState(0);
  function setFilter(value: string) {
    changeFilter(value);
    setPage(0);
  }
  const [message, setMessage] = useState("");
  const lines = sheet?.lines ?? [];
  const posted = !!sheet?.postedAt;
  const remaining = lines.filter((i) => i.count === null).length;
  const changed = lines.filter(
    (i) => i.count !== null && i.count !== i.onHand,
  ).length;
  const visible = lines.filter((i) =>
    [i.sku, i.name, i.ean].some((v) =>
      v?.toLowerCase().includes(filter.toLowerCase()),
    ),
  );
  const pageSize = 100;
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const current = Math.min(page, pages - 1);
  const scopeName = (scope: Draft["scope"]) =>
    scope === "full" ? (pl ? "Pełna" : "Full") : pl ? "Częściowa" : "Partial";
  function update(rows: CountLine[]) {
    if (sheet) setSheet({ ...sheet, lines: rows });
    setMessage("");
  }
  function edit(id: string, count: number | null) {
    update(lines.map((i) => (i.id === id ? { ...i, count } : i)));
  }
  function scan(r: StockChoice) {
    const found = lines.find((i) => i.id === r.id);
    if (found) edit(r.id, (found.count ?? 0) + 1);
    else if (sheet?.scope === "partial") update([{ ...r, count: 1 }, ...lines]);
    setFilter(r.sku);
  }
  async function run(action: () => Promise<void>) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await action();
    } catch {
      setError(
        pl
          ? "Operacja nie powiodła się. Sprawdź połączenie oraz czy ktoś zmienił arkusz lub stan. Odśwież stany i przelicz zmienione pozycje."
          : "Operation failed. Check connection and sheet version. Refresh stock and recount changed items.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function save(post: boolean) {
    if (!sheet || busy) return;
    if (
      post &&
      !window.confirm(
        pl
          ? `Zatwierdzić inwentaryzację? Liczba korekt: ${changed}. Zmian nie można cofnąć.`
          : `Post stocktake with ${changed} adjustments? This cannot be undone.`,
      )
    )
      return;
    await run(async () => {
      const body: CountInput = {
        id: sheet.id,
        scope: sheet.scope,
        revision: sheet.revision,
        post,
        lines: lines.map(({ id, onHand, count, version }) => ({
          id,
          onHand,
          count,
          version,
        })),
      };
      const result = await apiRequest<CountSheet>(path, {
        method: "POST",
        body,
      });
      setSheet(result);
      setFilter("");
      setMessage(
        post
          ? pl
            ? "Zatwierdzono inwentaryzację"
            : "Stocktake posted"
          : pl
            ? "Zapisano szkic"
            : "Draft saved",
      );
      void client.invalidateQueries();
    });
  }
  return (
    <div className="space-y-5">
      <Link href="/inventory" className="text-sm underline">
        {pl ? "Magazyn" : "Inventory"}
      </Link>
      <h1 className="text-2xl font-semibold">
        {pl ? "Inwentaryzacja" : "Stocktake"}
      </h1>
      {(catalog.isError || history.isError) && (
        <p role="alert">
          {pl ? "Nie udało się pobrać danych" : "Could not load data"}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <fieldset className="space-y-4" disabled={busy}>
        {!sheet ? (
          <>
            <div className="flex flex-wrap gap-3">
              {(["full", "partial"] as const).map((scope) => (
                <Button
                  key={scope}
                  disabled={!catalog.data?.length}
                  onClick={() =>
                    void run(async () => {
                      const { data } = await catalog.refetch({
                        throwOnError: true,
                      });
                      setSheet({
                        scope,
                        revision: 0,
                        lines: scope === "full" ? (data ?? []).map(blank) : [],
                      });
                      setFilter("");
                    })
                  }
                >
                  {scopeName(scope)}
                </Button>
              ))}
            </div>
            <h2 className="font-semibold">
              {pl ? "Szkice i historia" : "Drafts and history"}
            </h2>
            {history.data?.length === 0 && (
              <p>{pl ? "Brak arkuszy" : "No stocktakes"}</p>
            )}
            {history.data?.map((row) => (
              <button
                key={row.id}
                className="flex w-full flex-wrap justify-between gap-3 rounded-lg border p-4 hover:bg-accent"
                onClick={() =>
                  void run(async () => {
                    setSheet(await apiRequest<CountSheet>(path + "/" + row.id));
                    setFilter("");
                  })
                }
              >
                <strong>{scopeName(row.scope)}</strong>
                <span>{new Date(row.updatedAt).toLocaleString(locale)}</span>
                <span>
                  {row.postedAt
                    ? pl
                      ? "Zatwierdzona"
                      : "Posted"
                    : pl
                      ? "Szkic"
                      : "Draft"}
                </span>
              </button>
            ))}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <strong>{scopeName(sheet.scope)}</strong>
              <span>
                {pl ? "Policzono" : "Counted"} {lines.length - remaining} /{" "}
                {lines.length} · {pl ? "Korekty" : "Adjustments"} {changed}
              </span>
              <Button
                variant="outline"
                onClick={() => {
                  if (
                    !posted &&
                    !message &&
                    lines.length &&
                    !window.confirm(
                      pl
                        ? "Opuścić arkusz bez zapisywania zmian?"
                        : "Leave without saving changes?",
                    )
                  )
                    return;
                  setSheet(undefined);
                  setError("");
                  setMessage("");
                }}
              >
                {pl ? "Lista arkuszy" : "All stocktakes"}
              </Button>
              {!posted && (
                <>
                  <Button
                    variant="outline"
                    disabled={!lines.length}
                    onClick={() => void save(false)}
                  >
                    {pl ? "Zapisz szkic" : "Save draft"}
                  </Button>
                  <Button
                    disabled={!lines.length || remaining > 0}
                    onClick={() => void save(true)}
                  >
                    {pl ? "Zatwierdź" : "Post stocktake"}
                  </Button>
                </>
              )}
            </div>
            {!posted && (
              <>
                <p className="text-sm text-muted-foreground">
                  {pl
                    ? "Skan lub wybór produktu dodaje jedną sztukę. Wpisz 0, gdy produktu nie ma."
                    : "Scan or select to add one unit. Enter 0 for missing stock."}
                </p>
                <ProductPicker
                  products={
                    sheet.scope === "full"
                      ? lines.map((i) => ({
                          ...i,
                          priceCents: 0,
                          currency: "",
                          sellable: 0,
                        }))
                      : (catalog.data ?? [])
                  }
                  add={scan}
                />
                <Button
                  variant="outline"
                  onClick={() =>
                    void run(async () => {
                      const { data } = await catalog.refetch({
                        throwOnError: true,
                      });
                      const old = new Map(lines.map((i) => [i.id, i]));
                      const rows = (data ?? [])
                        .filter((i) => sheet.scope === "full" || old.has(i.id))
                        .map((i) => {
                          const before = old.get(i.id);
                          return before &&
                            before.version === i.version &&
                            before.onHand === i.onHand
                            ? before
                            : blank(i);
                        });
                      if (
                        window.confirm(
                          pl
                            ? "Odświeżyć stany? Zmienione produkty trzeba będzie policzyć ponownie. Usunięte znikną z arkusza."
                            : "Refresh stock? Changed products will need a recount. Deleted products will be removed.",
                        )
                      ) {
                        update(rows);
                        setFilter("");
                      }
                    })
                  }
                >
                  {pl ? "Odśwież stany" : "Refresh stock"}
                </Button>
              </>
            )}
            <input
              type="search"
              className={fieldStyle}
              aria-label={pl ? "Filtruj arkusz" : "Filter sheet"}
              placeholder={pl ? "Filtruj arkusz" : "Filter sheet"}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {pages > 1 && (
              <div className="flex items-center gap-3">
                <Button
                  variant="outline"
                  disabled={!current}
                  onClick={() => setPage(current - 1)}
                >
                  {pl ? "Poprzednia" : "Previous"}
                </Button>
                <span>
                  {current + 1} / {pages}
                </span>
                <Button
                  variant="outline"
                  disabled={current === pages - 1}
                  onClick={() => setPage(current + 1)}
                >
                  {pl ? "Następna" : "Next"}
                </Button>
              </div>
            )}
            <div
              key={current}
              className="max-h-[55vh] overflow-auto rounded-xl border"
            >
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-muted">
                  <tr>
                    {(pl
                      ? [
                          "Produkt",
                          "Stan systemowy",
                          "Stan faktyczny",
                          "Różnica",
                          "",
                        ]
                      : ["Product", "On hand", "Counted", "Difference", ""]
                    ).map((h) => (
                      <th className="p-3" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible
                    .slice(current * pageSize, (current + 1) * pageSize)
                    .map((i) => (
                      <tr key={i.id} className="border-t">
                        <td className="p-3">
                          {i.name}
                          <div className="text-muted-foreground">
                            {i.sku} · {i.ean}
                          </div>
                        </td>
                        <td className="p-3">{i.onHand}</td>
                        <td className="p-3">
                          {posted ? (
                            i.count
                          ) : (
                            <input
                              className={fieldStyle + " max-w-28"}
                              type="number"
                              min="0"
                              aria-label={
                                (pl ? "Stan faktyczny " : "Counted ") + i.sku
                              }
                              value={i.count ?? ""}
                              onChange={(e) => {
                                const n = e.target.valueAsNumber;
                                edit(
                                  i.id,
                                  Number.isInteger(n) &&
                                    n >= 0 &&
                                    n <= 999999999
                                    ? n
                                    : null,
                                );
                              }}
                            />
                          )}
                        </td>
                        <td className="p-3 font-semibold">
                          {i.count === null
                            ? "—"
                            : (i.count > i.onHand ? "+" : "") +
                              (i.count - i.onHand)}
                        </td>
                        <td>
                          {!posted && sheet.scope === "partial" && (
                            <Button
                              variant="outline"
                              onClick={() =>
                                update(lines.filter((l) => l.id !== i.id))
                              }
                            >
                              {pl ? "Usuń" : "Remove"}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </fieldset>
    </div>
  );
}
