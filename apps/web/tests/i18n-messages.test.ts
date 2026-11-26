import { describe, expect, it } from "vitest";
import enMessages from "../messages/en.json";
import plMessages from "../messages/pl.json";
import {
  isSupportedLocale,
  negotiateLocaleFromHeader,
} from "../src/i18n/config";

function collectLeafKeys(
  node: unknown,
  prefix = "",
): ReadonlyArray<readonly [string, string]> {
  if (typeof node === "string") {
    return [[prefix, node]];
  }
  if (typeof node !== "object" || node === null || Array.isArray(node)) {
    return [];
  }

  const entries: Array<readonly [string, string]> = [];
  for (const [key, value] of Object.entries(node)) {
    const nextPrefix = prefix.length > 0 ? `${prefix}.${key}` : key;
    entries.push(...collectLeafKeys(value, nextPrefix));
  }
  return entries;
}

describe("i18n message catalogs and locale negotiation", () => {
  it("keeps 100% key parity between en.json and pl.json", () => {
    const enLeaves = collectLeafKeys(enMessages);
    const plLeaves = collectLeafKeys(plMessages);

    const enKeys = enLeaves.map(([key]) => key).sort();
    const plKeys = plLeaves.map(([key]) => key).sort();

    expect(plKeys).toEqual(enKeys);
    for (const [key, value] of plLeaves) {
      expect(
        value.trim().length,
        `Empty translation for "${key}"`,
      ).toBeGreaterThan(0);
    }
  });

  it("negotiates supported locales from Accept-Language headers", () => {
    expect(isSupportedLocale("en")).toBe(true);
    expect(isSupportedLocale("pl")).toBe(true);
    expect(isSupportedLocale("de")).toBe(false);

    expect(negotiateLocaleFromHeader("pl-PL,pl;q=0.9,en-US;q=0.8")).toBe("pl");
    expect(negotiateLocaleFromHeader("de-DE,pl;q=0.7,en;q=0.5")).toBe("pl");
    expect(negotiateLocaleFromHeader("fr-FR,de-DE;q=0.8")).toBe("en");
    expect(negotiateLocaleFromHeader(null)).toBe("en");
  });
});
