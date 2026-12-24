import type {
  AnalyticsOverviewQuery,
  AnalyticsOverviewResponse,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function getAnalyticsOverview(
  query: AnalyticsOverviewQuery = {},
  signal?: AbortSignal,
): Promise<AnalyticsOverviewResponse> {
  const params = new URLSearchParams();
  if (query.period) params.set("period", query.period);
  if (query.integrationId) params.set("integrationId", query.integrationId);
  const encoded = params.toString();
  const qs = encoded.length > 0 ? `?${encoded}` : "";
  return apiRequest<AnalyticsOverviewResponse>(
    `/v1/analytics/overview${qs}`,
    {
      method: "GET",
      signal,
    },
  );
}
