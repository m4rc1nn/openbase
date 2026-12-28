"use client";

import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  TABLE_PAGE_SIZE_OPTIONS,
  parsePageSizeParam,
  type TablePageSizeSetting,
} from "./table-page-size";

export interface DataTablePageSizeSelectProps {
  readonly value: TablePageSizeSetting;
  readonly onChange: (next: TablePageSizeSetting) => void;
}

export function DataTablePageSizeSelect({
  value,
  onChange,
}: DataTablePageSizeSelectProps) {
  const t = useTranslations("dataTable");

  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">
        {t("showRows")}
      </span>
      <Select
        value={String(value)}
        onValueChange={(nextValue) => {
          if (!nextValue) return;
          onChange(parsePageSizeParam(nextValue));
        }}
      >
        <SelectTrigger
          aria-label={t("showRows")}
          className="h-9 min-w-24 bg-card text-xs font-medium tabular-nums"
        >
          <SelectValue>
            {value === "all" ? t("showAll") : String(value)}
          </SelectValue>
        </SelectTrigger>
        <SelectContent align="end">
          {TABLE_PAGE_SIZE_OPTIONS.map((option) => (
            <SelectItem key={option} value={String(option)}>
              {option}
            </SelectItem>
          ))}
          <SelectItem value="all">{t("showAll")}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
