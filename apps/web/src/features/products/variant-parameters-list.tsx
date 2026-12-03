"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { parseVariantParameters } from "./variant-parameters";

export interface VariantParametersListProps {
  readonly attributes: Readonly<Record<string, unknown>> | undefined;
}

export function VariantParametersList({
  attributes,
}: VariantParametersListProps) {
  const t = useTranslations("products.variantParameters");
  const rows = parseVariantParameters(attributes);

  if (rows.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("empty")}</p>;
  }

  return (
    <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-xs"
        >
          <div className="min-w-0">
            <dt className="truncate font-medium text-foreground">{row.name}</dt>
            <dd
              translate="no"
              className="truncate font-mono text-[11px] text-muted-foreground"
            >
              {row.key}
            </dd>
          </div>
          <Badge variant="secondary" className="max-w-[55%] truncate">
            {row.value}
          </Badge>
        </div>
      ))}
    </dl>
  );
}
