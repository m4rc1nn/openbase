"use client";
import { useState } from "react";
import { useLocale } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { StockChoice, ManualOrder } from "@openbase/contracts";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/api/client";
import {
  ProductPicker,
  useChoices,
  fieldStyle,
} from "@/features/inventory/product-picker";

type Line = StockChoice & { quantity: number; price: string };
const cents = (v: string) => Math.round(Number(v) * 100);
export default function NewOrder() {
  const pl = useLocale() === "pl";
  const router = useRouter();
  const client = useQueryClient();
  const catalog = useChoices();
  const [items, setItems] = useState<Line[]>([]);
  const [requestId] = useState(() => crypto.randomUUID());
  const [payment, setPayment] = useState<ManualOrder["payment"]>("transfer");
  const [delivery, setDelivery] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const total = items.reduce(
    (s, i) => s + i.quantity * cents(i.price),
    cents(delivery),
  );
  function change(id: string, patch: Partial<Line>) {
    setItems((rows) => rows.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }
  const fields = [
    ["name", pl ? "Imię i nazwisko" : "Full name"],
    ["email", "Email"],
    ["phoneNumber", pl ? "Telefon" : "Phone"],
    ["street", pl ? "Ulica" : "Street"],
    ["buildingNumber", pl ? "Numer domu" : "Building number"],
    ["apartmentNumber", pl ? "Numer lokalu" : "Apartment"],
    ["postalCode", pl ? "Kod pocztowy" : "Postal code"],
    ["city", pl ? "Miejscowość" : "City"],
    ["countryCode", pl ? "Kod kraju" : "Country code"],
  ] as const;
  return (
    <form
      className="mx-auto max-w-5xl space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !items.length) return;
        const data = new FormData(e.currentTarget);
        const read = (key: string) => String(data.get(key) ?? "").trim();
        const body: ManualOrder = {
          requestId,
          address: {
            name: read("name"),
            email: read("email"),
            phoneNumber: read("phoneNumber") || undefined,
            street: read("street"),
            buildingNumber: read("buildingNumber"),
            apartmentNumber: read("apartmentNumber") || undefined,
            postalCode: read("postalCode"),
            city: read("city"),
            countryCode: read("countryCode").toUpperCase(),
          },
          deliveryMethod: read("deliveryMethod"),
          deliveryCents: cents(delivery),
          payment,
          paid: payment !== "cod" && data.has("paid"),
          notes: read("notes"),
          items: items.map((i) => ({
            id: i.id,
            quantity: i.quantity,
            priceCents: cents(i.price),
          })),
        };
        setBusy(true);
        setError("");
        try {
          const result = await apiRequest<{ id: string }>("/v1/orders/manual", {
            method: "POST",
            body,
          });
          void client.invalidateQueries();
          router.push("/orders/" + result.id);
        } catch {
          setError(
            pl
              ? "Nie udało się potwierdzić zamówienia. Sprawdź dane i dostępne ilości przed ponowieniem."
              : "Could not confirm order. Check details and availability before retrying.",
          );
          const fresh = await catalog.refetch();
          setItems((rows) =>
            rows.map((i) => ({
              ...i,
              sellable: fresh.data?.find((r) => r.id === i.id)?.sellable ?? 0,
            })),
          );
          setBusy(false);
        }
      }}
    >
      <Link href="/orders" className="text-sm underline">
        {pl ? "Zamówienia" : "Orders"}
      </Link>
      <h1 className="text-2xl font-semibold">
        {pl ? "Dodaj zamówienie" : "Add order"}
      </h1>
      <fieldset disabled={busy} className="space-y-5">
        <section className="space-y-3 rounded-xl border p-5">
          <h2 className="font-semibold">{pl ? "Produkty" : "Products"}</h2>
          {catalog.isError ? (
            <p role="alert">
              {pl ? "Nie pobrano produktów" : "Could not load products"}
            </p>
          ) : (
            <ProductPicker
              sale
              products={(catalog.data ?? []).filter(
                (r) => r.currency === "PLN",
              )}
              add={(r) => {
                const found = items.find((i) => i.id === r.id);
                if (found) change(r.id, { quantity: found.quantity + 1 });
                else
                  setItems([
                    ...items,
                    {
                      ...r,
                      quantity: 1,
                      price: (r.priceCents / 100).toFixed(2),
                    },
                  ]);
              }}
            />
          )}
          {items.map((i) => (
            <div
              key={i.id}
              className="flex flex-wrap items-end gap-3 border-t pt-3 text-sm"
            >
              <div className="min-w-48 flex-1">
                {i.name} · {i.sku}
                <p
                  className={
                    i.quantity > i.sellable
                      ? "text-destructive"
                      : "text-muted-foreground"
                  }
                >
                  {pl ? "Dostępne" : "Available"} {i.sellable}
                </p>
              </div>
              <label className="w-24">
                {pl ? "Ilość" : "Quantity"}
                <input
                  required
                  type="number"
                  min={1}
                  max={Math.min(i.sellable, 100000)}
                  value={i.quantity || ""}
                  className={fieldStyle}
                  onChange={(e) =>
                    change(i.id, { quantity: Number(e.target.value) })
                  }
                />
              </label>
              <label className="w-32">
                {pl ? "Cena brutto" : "Unit price"} PLN
                <input
                  required
                  type="number"
                  step=".01"
                  min="0"
                  max="9999999.99"
                  value={i.price}
                  className={fieldStyle}
                  onChange={(e) => change(i.id, { price: e.target.value })}
                />
              </label>
              <Button
                variant="outline"
                type="button"
                onClick={() => setItems(items.filter((row) => row.id !== i.id))}
              >
                {pl ? "Usuń" : "Remove"}
              </Button>
            </div>
          ))}
        </section>
        <section className="grid gap-4 rounded-xl border p-5 text-sm sm:grid-cols-3">
          <h2 className="col-span-full text-base font-semibold">
            {pl ? "Klient i dostawa" : "Customer and delivery"}
          </h2>
          {fields.map(([name, label]) => (
            <label key={name}>
              {label}
              <input
                className={fieldStyle}
                name={name}
                type={name === "email" ? "email" : "text"}
                required={name !== "phoneNumber" && name !== "apartmentNumber"}
                maxLength={name === "countryCode" ? 2 : 200}
                defaultValue={name === "countryCode" ? "PL" : ""}
              />
            </label>
          ))}
          <label>
            {pl ? "Sposób dostawy" : "Delivery method"}
            <input
              required
              name="deliveryMethod"
              maxLength={200}
              className={fieldStyle}
            />
          </label>
          <label>
            {pl ? "Koszt dostawy" : "Delivery cost"} PLN
            <input
              required
              type="number"
              min="0"
              step=".01"
              max="9999999.99"
              className={fieldStyle}
              value={delivery}
              onChange={(e) => setDelivery(e.target.value)}
            />
          </label>
          <label>
            {pl ? "Płatność" : "Payment"}
            <select
              className={fieldStyle}
              value={payment}
              onChange={(e) =>
                setPayment(e.target.value as ManualOrder["payment"])
              }
            >
              <option value="transfer">
                {pl ? "Przelew" : "Bank transfer"}
              </option>
              <option value="card">{pl ? "Karta" : "Card"}</option>
              <option value="cash">{pl ? "Gotówka" : "Cash"}</option>
              <option value="cod">
                {pl ? "Pobranie" : "Cash on delivery"}
              </option>
            </select>
          </label>
          {payment !== "cod" && (
            <label>
              <input type="checkbox" name="paid" /> {pl ? "Opłacone" : "Paid"}
            </label>
          )}
          <label className="col-span-full">
            {pl ? "Uwagi" : "Notes"}
            <textarea name="notes" maxLength={2000} className={fieldStyle} />
          </label>
        </section>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <strong>
            {pl ? "Razem" : "Total"} {(total / 100).toFixed(2)} PLN
          </strong>
          <Button
            disabled={
              !items.length ||
              busy ||
              (payment === "cod" && total === 0) ||
              items.some((i) => i.quantity > i.sellable)
            }
            type="submit"
          >
            {pl
              ? "Utwórz zamówienie i zarezerwuj towar"
              : "Create order and reserve stock"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
