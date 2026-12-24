"use client";

import { Boxes, Package } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { StorageViewMode } from "@/stores/ui-store";

export interface StorageViewToggleProps {
  readonly value: StorageViewMode;
  readonly onChange: (mode: StorageViewMode) => void;
}

export function StorageViewToggle({ value, onChange }: StorageViewToggleProps) {
  const t = useTranslations("products");

  return (
    <div
      role="group"
      aria-label={t("toolbar.viewModeAria")}
      className="inline-flex h-8 shrink-0 items-center rounded-lg border border-border bg-muted/40 p-0.5"
    >
      <button
        type="button"
        aria-pressed={value === "variants"}
        onClick={() => onChange("variants")}
        className={cn(
          "inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          value === "variants"
            ? "bg-background font-medium text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Boxes aria-hidden="true" className="size-3.5" />
        <span>{t("toolbar.viewMode.variants")}</span>
      </button>
      <button
        type="button"
        aria-pressed={value === "products"}
        onClick={() => onChange("products")}
        className={cn(
          "inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          value === "products"
            ? "bg-background font-medium text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Package aria-hidden="true" className="size-3.5" />
        <span>{t("toolbar.viewMode.products")}</span>
      </button>
    </div>
  );
}
