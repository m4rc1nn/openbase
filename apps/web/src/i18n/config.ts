export const SUPPORTED_LOCALES = ["en", "pl"] as const;

export type AppLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: AppLocale = "en";
export const LOCALE_COOKIE_NAME = "NEXT_LOCALE";

export const LOCALE_LABELS: Readonly<Record<AppLocale, string>> = {
  en: "English",
  pl: "Polski",
};

export function isSupportedLocale(
  value: string | undefined | null,
): value is AppLocale {
  return value === "en" || value === "pl";
}

export function negotiateLocaleFromHeader(
  acceptLanguage: string | null | undefined,
): AppLocale {
  if (!acceptLanguage) {
    return DEFAULT_LOCALE;
  }

  const candidates = acceptLanguage
    .split(",")
    .map((part) => {
      const [rawTag, ...params] = part.trim().split(";");
      const tag = (rawTag ?? "").toLowerCase();
      let q = 1;
      for (const param of params) {
        const trimmed = param.trim();
        if (trimmed.startsWith("q=")) {
          const parsed = Number.parseFloat(trimmed.slice(2));
          if (Number.isFinite(parsed)) {
            q = parsed;
          }
        }
      }
      return { tag, q };
    })
    .filter((entry) => entry.tag.length > 0 && entry.q > 0)
    .sort((a, b) => b.q - a.q);

  for (const candidate of candidates) {
    const baseTag = candidate.tag.split("-")[0];
    if (isSupportedLocale(baseTag)) {
      return baseTag;
    }
  }

  return DEFAULT_LOCALE;
}
