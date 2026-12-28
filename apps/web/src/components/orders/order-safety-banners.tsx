"use client";

import {
  OrderStatus,
  parseOrderCompensationFailure,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  type CodBlockCode,
  type OrderSummary,
} from "@openbase/contracts";
import { AlertOctagon, AlertTriangle, Banknote } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";

function findKnownOrderStatus(value: string): OrderStatus | null {
  for (const status of Object.values(OrderStatus)) {
    if (status === value) {
      return status;
    }
  }
  return null;
}

export interface OrderSafetyBannersProps {
  readonly order: OrderSummary;
  readonly supportedCodCurrencies?: readonly string[];
  readonly className?: string;
}

type CodBlockedMessageKey =
  | "safety.codBlocked.UNSUPPORTED_CURRENCY"
  | "safety.codBlocked.CURRENCY_MISMATCH"
  | "safety.codBlocked.UNVERIFIED_COD_AMOUNT"
  | "safety.codBlocked.AMOUNT_DISCREPANCY"
  | "safety.codBlocked.ZERO_OR_NEGATIVE_OUTSTANDING"
  | "safety.codBlocked.INVALID_AMOUNT";

function resolveCodBlockMessageKey(code: CodBlockCode): CodBlockedMessageKey {
  switch (code) {
    case "UNSUPPORTED_CURRENCY":
      return "safety.codBlocked.UNSUPPORTED_CURRENCY";
    case "CURRENCY_MISMATCH":
      return "safety.codBlocked.CURRENCY_MISMATCH";
    case "UNVERIFIED_COD_AMOUNT":
      return "safety.codBlocked.UNVERIFIED_COD_AMOUNT";
    case "AMOUNT_DISCREPANCY":
      return "safety.codBlocked.AMOUNT_DISCREPANCY";
    case "ZERO_OR_NEGATIVE_OUTSTANDING":
      return "safety.codBlocked.ZERO_OR_NEGATIVE_OUTSTANDING";
    case "INVALID_AMOUNT":
      return "safety.codBlocked.INVALID_AMOUNT";
  }
}

export function OrderSafetyBanners({
  order,
  supportedCodCurrencies,
  className,
}: OrderSafetyBannersProps) {
  const t = useTranslations("orders");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  const conflict = parseOrderMarketplaceConflict(order.metadata);
  const compensationFailure = parseOrderCompensationFailure(order.metadata);
  const cod = resolveCodAmountDue(order, {
    supportedCurrencies: supportedCodCurrencies,
  });

  if (!conflict && !compensationFailure && !cod.isCod) {
    return null;
  }

  return (
    <div className={cn("space-y-2.5", className)}>
      {conflict ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/50 bg-destructive/10 p-3.5 text-sm text-destructive"
        >
          <AlertOctagon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">
              {t("safety.marketplaceConflictTitle")}
            </p>
            <p className="text-xs leading-relaxed">
              {t("safety.marketplaceConflictDescription", {
                existingStatus: (() => {
                  const known = findKnownOrderStatus(conflict.existingStatus);
                  return known ? t(`status.${known}`) : conflict.existingStatus;
                })(),
              })}
            </p>
          </div>
        </div>
      ) : null}

      {compensationFailure ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/50 bg-destructive/10 p-3.5 text-sm text-destructive"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">
              {t("safety.compensationFailureTitle")}
            </p>
            <p className="text-xs leading-relaxed">
              {t("safety.compensationFailureDescriptionPlain")}
            </p>
            <details className="text-[11px] opacity-80">
              <summary className="cursor-pointer font-medium">
                {tCommon("technicalDetails")}
              </summary>
              <span translate="no" className="mt-1 block font-mono break-all">
                {compensationFailure.shipmentId}
              </span>
            </details>
          </div>
        </div>
      ) : null}

      {cod.isCod && cod.status === "RESOLVED" ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3.5 text-sm text-amber-900 dark:text-amber-200"
        >
          <Banknote aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold tabular-nums">
              {t("safety.codResolvedTitle", {
                amount: formatMoney(cod.amount, cod.currency, locale),
              })}
            </p>
            <p className="text-xs leading-relaxed">
              {t("safety.codResolvedDescription")}
            </p>
          </div>
        </div>
      ) : null}

      {cod.isCod && cod.status === "BLOCKED" ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/50 bg-destructive/10 p-3.5 text-sm text-destructive"
        >
          <AlertOctagon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">{t("safety.codBlockedTitle")}</p>
            <p className="text-xs leading-relaxed">
              {t(resolveCodBlockMessageKey(cod.code), {
                currency: cod.currency,
              })}
            </p>
            <p className="text-xs leading-relaxed opacity-90">
              {t("safety.codBlockedActionHint")}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
