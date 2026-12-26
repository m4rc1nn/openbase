"use client";

import { ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { PageHeader } from "@/components/openbase/page-header";
import { QueryNoticeCard } from "@/components/openbase/query-state-cards";
import { CreateDeliveryBody } from "./create-delivery-body";
import { EditDeliveryLoader } from "./edit-delivery-body";

export interface DeliveryEditorProps {
  readonly mode: "create" | "edit";
  readonly deliveryId?: string;
}

export function DeliveryEditor({ mode, deliveryId }: DeliveryEditorProps) {
  const { user } = useAuth();
  const t = useTranslations("deliveries");
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));
  const canReceiveDeliveries =
    canWriteInventory || Boolean(user?.scopes.includes("deliveries:receive"));

  if (mode === "create" && user && !canWriteInventory) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageDescription")} />
        <QueryNoticeCard
          icon={<ShieldAlert aria-hidden="true" className="size-4" />}
          title={t("noAccessTitle")}
          description={t("noAccessDescription")}
        />
      </div>
    );
  }

  if (mode === "edit" && user && !canReceiveDeliveries) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageDescription")} />
        <QueryNoticeCard
          icon={<ShieldAlert aria-hidden="true" className="size-4" />}
          title={t("noAccessTitle")}
          description={t("noAccessDescription")}
        />
      </div>
    );
  }

  if (mode === "edit" && deliveryId) {
    return (
      <EditDeliveryLoader
        deliveryId={deliveryId}
        canWriteInventory={canWriteInventory}
        canReceiveDeliveries={canReceiveDeliveries}
      />
    );
  }

  return <CreateDeliveryBody />;
}
