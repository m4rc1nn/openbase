import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AnalyticsDashboard } from "@/features/analytics/analytics-dashboard";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("analyticsTitle"),
  };
}

export default function AnalyticsPage() {
  return <AnalyticsDashboard />;
}
