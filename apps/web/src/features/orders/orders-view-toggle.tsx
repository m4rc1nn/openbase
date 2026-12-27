"use client";

import { LayoutGrid, Table2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { SegmentedControl } from "@/components/openbase/segmented-control";
import type { OrdersViewMode } from "@/stores/ui-store";

export interface OrdersViewToggleProps {
  readonly value: OrdersViewMode;
  readonly onChange: (mode: OrdersViewMode) => void;
}

export function OrdersViewToggle({ value, onChange }: OrdersViewToggleProps) {
  const t = useTranslations("orders");

  return (
    <SegmentedControl
      ariaLabel={t("toolbar.viewModeAria")}
      value={value}
      onChange={onChange}
      options={[
        {
          value: "table",
          label: t("toolbar.viewMode.table"),
          icon: <Table2 aria-hidden="true" className="size-3.5" />,
        },
        {
          value: "blocks",
          label: t("toolbar.viewMode.blocks"),
          icon: <LayoutGrid aria-hidden="true" className="size-3.5" />,
        },
      ]}
    />
  );
}
