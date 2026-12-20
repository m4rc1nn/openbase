import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DeliveryEditor } from "@/features/deliveries/delivery-editor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("deliveriesTitle"),
  };
}

export default async function EditDeliveryPage({
  params,
}: {
  readonly params: Promise<{ readonly id: string }>;
}) {
  const { id } = await params;
  return <DeliveryEditor mode="edit" deliveryId={id} />;
}
