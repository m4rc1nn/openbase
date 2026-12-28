export function formatMoney(
  amount: string | number,
  currency: string,
  locale?: string,
): string {
  const numeric = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(numeric)) {
    return `${String(amount)} ${currency}`;
  }

  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(numeric);
  } catch {
    return `${numeric.toFixed(2)} ${currency}`;
  }
}

export function formatLocalDate(
  iso: string | null | undefined,
  locale?: string,
): string {
  if (!iso) {
    return "-";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
  }).format(date);
}

export function formatTimestamp(
  iso: string | null | undefined,
  locale?: string,
): string {
  if (!iso) {
    return "-";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatNumber(
  value: number | string,
  locale?: string,
  options?: Intl.NumberFormatOptions,
): string {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return String(value);
  }
  try {
    return new Intl.NumberFormat(locale, options).format(numeric);
  } catch {
    return String(numeric);
  }
}

export function formatPercent(
  value: number,
  locale?: string,
  fractionDigits = 1,
): string {
  if (!Number.isFinite(value)) {
    return "-";
  }
  const formatted = formatNumber(value, locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
  return `${formatted}%`;
}

export function parseDecimalInput(raw: string): number | null {
  const normalized = raw.trim().replace(/\s+/g, "").replace(",", ".");
  if (!normalized) {
    return null;
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toLocalDateBoundaryIso(
  value: string,
  boundary: "start" | "end",
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return value;
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const localDate =
    boundary === "start"
      ? new Date(year, month, day, 0, 0, 0, 0)
      : new Date(year, month, day, 23, 59, 59, 999);
  if (Number.isNaN(localDate.getTime())) {
    return value;
  }
  return localDate.toISOString();
}
