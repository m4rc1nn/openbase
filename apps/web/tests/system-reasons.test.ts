import { describe, expect, it } from "vitest";
import enMessages from "../messages/en.json";
import plMessages from "../messages/pl.json";
import {
  formatInventoryMovementReason,
  formatOrderHistoryReason,
} from "../src/lib/system-reasons";

function createMapTranslator(
  dict: Record<string, string>,
): (key: string, values?: Record<string, string | number>) => string {
  return (key, values) => {
    let out = dict[key] ?? key;
    if (values) {
      for (const [k, v] of Object.entries(values)) {
        out = out.replaceAll(`{${k}}`, String(v));
      }
    }
    return out;
  };
}

describe("system reason localization", () => {
  it("translates inventory movement system reasons in Polish and English", () => {
    const tPl = createMapTranslator(
      plMessages.products.movementsTable.systemReasons,
    );
    const tEn = createMapTranslator(
      enMessages.products.movementsTable.systemReasons,
    );

    expect(formatInventoryMovementReason("Delivery PZ/2026/0001", tPl)).toBe(
      "Przyjęcie dostawy PZ/2026/0001",
    );
    expect(
      formatInventoryMovementReason(
        "Delivery PZ/2026/0002 (from ZD/2026/0001)",
        tPl,
      ),
    ).toBe("Przyjęcie dostawy PZ/2026/0002 (z planowanej ZD/2026/0001)");
    expect(
      formatInventoryMovementReason(
        "Opening balance initialized from marketplace offer 7782653108",
        tPl,
      ),
    ).toBe("Stan początkowy pobrany z oferty 7782653108");
    expect(
      formatInventoryMovementReason(
        "Initial stock imported from Erli offer EXT-101",
        tPl,
      ),
    ).toBe("Stan początkowy pobrany z oferty Erli EXT-101");
    expect(
      formatInventoryMovementReason(
        "Initial stock imported from Erli offer EXT-101",
        tEn,
      ),
    ).toBe("Initial stock imported from Erli offer EXT-101");
    expect(
      formatInventoryMovementReason("Opening balance on product creation", tPl),
    ).toBe("Stan początkowy przy tworzeniu produktu");
    expect(formatInventoryMovementReason("Spreadsheet bulk edit", tPl)).toBe(
      "Edycja zbiorcza",
    );
    expect(
      formatInventoryMovementReason("Order dispatched (ord-123)", tEn),
    ).toBe("Order dispatched (ord-123)");
    expect(
      formatInventoryMovementReason("Ręczna korekta po inwentaryzacji", tPl),
    ).toBe("Ręczna korekta po inwentaryzacji");
    expect(formatInventoryMovementReason(null, tPl)).toBeNull();
  });

  it("translates order status history system reasons in Polish and English", () => {
    const tPl = createMapTranslator(plMessages.orders.detail.systemReasons);
    const tStatusPl = createMapTranslator(plMessages.orders.status);
    const tEn = createMapTranslator(enMessages.orders.detail.systemReasons);
    const tStatusEn = createMapTranslator(enMessages.orders.status);

    expect(
      formatOrderHistoryReason(
        "Order imported from Allegro with status PAID.",
        tPl,
        tStatusPl,
      ),
    ).toBe("Zamówienie pobrane z Allegro (status: Do realizacji).");
    expect(
      formatOrderHistoryReason(
        "Order imported from Allegro with status PAID (marketplace status: READY_FOR_PROCESSING).",
        tPl,
        tStatusPl,
      ),
    ).toBe("Zamówienie pobrane z Allegro (status: Do realizacji).");
    expect(
      formatOrderHistoryReason(
        "Allegro sync updated status from PAID to DISPATCHED.",
        tEn,
        tStatusEn,
      ),
    ).toBe("Status updated from Allegro sync: Ready to pack -> Dispatched.");
    expect(
      formatOrderHistoryReason(
        "Parcel scanned in transit by carrier.",
        tPl,
        tStatusPl,
      ),
    ).toBe("Przesyłka została zeskanowana przez kuriera (w trasie).");
    expect(
      formatOrderHistoryReason(
        "All packages delivered according to carrier tracking.",
        tPl,
        tStatusPl,
      ),
    ).toBe("Wszystkie paczki zostały doręczone według kuriera.");
    expect(
      formatOrderHistoryReason(
        "Klient poprosił o opóźnienie wysyłki",
        tPl,
        tStatusPl,
      ),
    ).toBe("Klient poprosił o opóźnienie wysyłki");
  });
});
