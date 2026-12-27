"use client";

import { Boxes, Package } from "lucide-react";
import { useTranslations } from "next-intl";
import { SegmentedControl } from "@/components/openbase/segmented-control";
import type { StorageViewMode } from "@/stores/ui-store";

export interface StorageViewToggleProps {
  readonly value: StorageViewMode;
  readonly onChange: (mode: StorageViewMode) => void;
}

export function StorageViewToggle({ value, onChange }: StorageViewToggleProps) {
  const t = useTranslations("products");

  return (
    <SegmentedControl
      ariaLabel={t("toolbar.viewModeAria")}
      value={value}
      onChange={onChange}
      options={[
        {
          value: "variants",
          label: t("toolbar.viewMode.variants"),
          icon: <Boxes aria-hidden="true" className="size-3.5" />,
        },
        {
          value: "products",
          label: t("toolbar.viewMode.products"),
          icon: <Package aria-hidden="true" className="size-3.5" />,
        },
      ]}
    />
  );
}
