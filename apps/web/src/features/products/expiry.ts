import type { ProductVariant } from "@openbase/contracts";

export type ExpiryStatus = "expired" | "near" | "ok";

export interface ProductExpirySummary {
  readonly nearestExpiresAt: string | null;
  readonly nearExpiryQuantity: number;
}

function toIsoDateString(
  year: number,
  monthIndex: number,
  day: number,
): string {
  const y = String(year).padStart(4, "0");
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formats an ISO calendar date (`YYYY-MM-DD`) in UTC so local browser
 * timezones never shift the displayed day backward or forward.
 */
export function formatIsoCalendarDate(
  isoDate: string | null | undefined,
  locale?: string,
): string {
  if (!isoDate) {
    return "-";
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    return isoDate;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(utcDate.getTime())) {
    return isoDate;
  }
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(utcDate);
}

/**
 * Computes the calendar cutoff date (`today + 2 months`), matching PostgreSQL
 * `CURRENT_DATE + INTERVAL '2 months'` month-end clamping behavior.
 */
export function getNearExpiryCutoffIsoDate(referenceDate = new Date()): string {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const day = referenceDate.getDate();

  const targetMonthTotal = month + 2;
  const targetYear = year + Math.floor(targetMonthTotal / 12);
  const targetMonth = targetMonthTotal % 12;
  const lastDayOfTargetMonth = new Date(
    targetYear,
    targetMonth + 1,
    0,
  ).getDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return toIsoDateString(targetYear, targetMonth, clampedDay);
}

export function classifyExpiryDate(
  isoDate: string | null | undefined,
  referenceDate = new Date(),
): ExpiryStatus | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return null;
  }
  const todayIso = toIsoDateString(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );
  if (isoDate < todayIso) {
    return "expired";
  }
  const cutoffIso = getNearExpiryCutoffIsoDate(referenceDate);
  if (isoDate <= cutoffIso) {
    return "near";
  }
  return "ok";
}

export function summarizeProductExpiry(
  variants: readonly Pick<
    ProductVariant,
    "nearestExpiresAt" | "nearExpiryQuantity"
  >[],
): ProductExpirySummary {
  let nearestExpiresAt: string | null = null;
  let nearExpiryQuantity = 0;

  for (const variant of variants) {
    if (variant.nearestExpiresAt) {
      if (
        nearestExpiresAt === null ||
        variant.nearestExpiresAt < nearestExpiresAt
      ) {
        nearestExpiresAt = variant.nearestExpiresAt;
      }
    }
    nearExpiryQuantity += variant.nearExpiryQuantity ?? 0;
  }

  return { nearestExpiresAt, nearExpiryQuantity };
}
