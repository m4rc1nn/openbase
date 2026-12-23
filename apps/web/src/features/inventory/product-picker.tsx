"use client";
import { useState } from "react";
import { useLocale } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { StockChoice } from "@openbase/contracts";
import { apiRequest } from "@/lib/api/client";
export const fieldStyle =
  "rounded-md border bg-background px-3 py-2 text-sm w-full min-w-0";
export function useChoices() {
  return useQuery({
    queryKey: ["stock-choices"],
    queryFn: () => apiRequest<StockChoice[]>("/v1/inventory/choices"),
    staleTime: 0,
    refetchOnMount: "always",
  });
}
export function ProductPicker({
  products,
  add,
  sale = false,
}: {
  products: StockChoice[];
  add: (row: StockChoice) => void;
  sale?: boolean;
}) {
  const pl = useLocale() === "pl";
  const [text, setText] = useState("");
  const q = text.trim().toLowerCase();
  const matches = !q
    ? []
    : products.filter((r) =>
        [r.name, r.sku, r.ean].some((v) => v?.toLowerCase().includes(q)),
      );
  function pick(row: StockChoice) {
    if (sale && row.sellable < 1) return;
    add(row);
    setText("");
  }
  const hint = pl ? "Nazwa, SKU lub skan kodu EAN" : "Name, SKU or scan EAN";
  return (
    <div className="space-y-2">
      <input
        type="search"
        className={fieldStyle}
        aria-label={hint}
        placeholder={hint}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const exact = matches.filter(
            (r) => r.ean === q || r.sku.toLowerCase() === q,
          );
          const row =
            exact.length === 1
              ? exact[0]
              : matches.length === 1
                ? matches[0]
                : null;
          if (q && row) pick(row);
        }}
      />
      {q && (
        <div className="max-h-52 overflow-auto rounded-md border">
          {!matches.length && (
            <p className="p-3">{pl ? "Brak wyników" : "No results"}</p>
          )}
          {matches.slice(0, 40).map((r) => (
            <button
              type="button"
              className="flex w-full justify-between gap-3 p-3 text-left hover:bg-accent disabled:opacity-50"
              key={r.id}
              disabled={sale && r.sellable < 1}
              onClick={() => pick(r)}
            >
              <span>
                {r.name} · {r.sku} · {r.ean}
              </span>
              <span>
                {sale
                  ? pl
                    ? "Dostępne"
                    : "Available"
                  : pl
                    ? "Stan"
                    : "On hand"}{" "}
                {sale ? r.sellable : r.onHand}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
