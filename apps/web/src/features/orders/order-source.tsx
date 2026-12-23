import { ExternalLink } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { OrderSummary } from "@openbase/contracts";

export function OrderSource({
  order,
  allegro,
}: {
  order: OrderSummary;
  allegro?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("orders.detail");
  return (
    <>
      {order.orderNumber && (
        <strong
          translate="no"
          className="font-semibold tabular-nums text-foreground"
        >
          #{order.orderNumber}
        </strong>
      )}
      {order.metadata?.source === "MANUAL" && (
        <span>{locale === "pl" ? "Ręczne" : "Manual"}</span>
      )}
      {allegro && (
        <a
          href={`https://salescenter.allegro.com/orders?query=${encodeURIComponent(order.externalOrderId)}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("openSource")}
          className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline"
        >
          Allegro <ExternalLink aria-hidden="true" className="size-3" />
        </a>
      )}
    </>
  );
}
