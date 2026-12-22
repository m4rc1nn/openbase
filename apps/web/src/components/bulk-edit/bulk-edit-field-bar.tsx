"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { BulkEditFieldDef } from "./types";

export interface BulkEditFieldBarProps<TRow, TDraft> {
  readonly fields: readonly BulkEditFieldDef<TRow, TDraft>[];
  readonly activeFieldIds: readonly string[];
  readonly onToggleField: (fieldId: string) => void;
  readonly trailingControl?: ReactNode;
}

export function BulkEditFieldBar<TRow, TDraft>({
  fields,
  activeFieldIds,
  onToggleField,
  trailingControl,
}: BulkEditFieldBarProps<TRow, TDraft>) {
  const t = useTranslations("bulkEdit");
  const visibleFields = fields.filter((f) => !f.hidden);
  const activeSet = new Set(activeFieldIds);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-foreground">
          {t("fieldsToEdit")}
        </span>
        <div
          role="group"
          aria-label={t("fieldsToEdit")}
          className="flex flex-wrap items-center gap-1.5"
        >
          {visibleFields.map((field) => {
            const active = activeSet.has(field.id);
            const isLastActive = active && activeFieldIds.length <= 1;
            return (
              <button
                key={field.id}
                type="button"
                aria-pressed={active}
                disabled={isLastActive}
                title={isLastActive ? t("atLeastOneField") : undefined}
                onClick={() => onToggleField(field.id)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "border-primary bg-primary text-primary-foreground shadow-xs"
                    : "border-border bg-background text-foreground/80 hover:bg-muted hover:text-foreground",
                  isLastActive && "cursor-not-allowed opacity-90",
                )}
              >
                {active ? (
                  <Check aria-hidden="true" className="size-3.5" />
                ) : null}
                <span>{field.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {trailingControl ? (
        <div className="flex flex-wrap items-center gap-2">
          {trailingControl}
        </div>
      ) : null}
    </div>
  );
}
