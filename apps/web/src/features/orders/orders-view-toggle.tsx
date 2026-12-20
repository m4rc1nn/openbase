"use client";

import { LayoutGrid, Table2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { OrdersViewMode } from "@/stores/ui-store";

export interface OrdersViewToggleProps {
  readonly value: OrdersViewMode;
  readonly onChange: (mode: OrdersViewMode) => void;
}

export function OrdersViewToggle({ value, onChange }: OrdersViewToggleProps) {
  const t = useTranslations("orders");

  return (
    <div
      role="group"
      aria-label={t("toolbar.viewModeAria")}
      className="inline-flex h-8 shrink-0 items-center rounded-lg border border-border bg-muted/40 p-0.5"
    >
      <button
        type="button"
        aria-pressed={value === "table"}
        onClick={() => onChange("table")}
        className={cn(
          "inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          value === "table"
            ? "bg-background font-medium text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Table2 aria-hidden="true" className="size-3.5" />
        <span>{t("toolbar.viewMode.table")}</span>
      </button>
      <button
        type="button"
        aria-pressed={value === "blocks"}
        onClick={() => onChange("blocks")}
        className={cn(
          "inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          value === "blocks"
            ? "bg-background font-medium text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <LayoutGrid aria-hidden="true" className="size-3.5" />
        <span>{t("toolbar.viewMode.blocks")}</span>
      </button>
    </div>
  );
}
