import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { DeliveryEditor } from "@/features/deliveries/delivery-editor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("deliveriesTitle"),
  };
}

export default function NewDeliveryPage() {
  return (
    <Suspense>
      <DeliveryEditor mode="create" />
    </Suspense>
  );
}
