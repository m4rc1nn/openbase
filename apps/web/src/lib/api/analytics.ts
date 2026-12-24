import type {
  AnalyticsOverviewQuery,
  AnalyticsOverviewResponse,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function getAnalyticsOverview(
  query: AnalyticsOverviewQuery = {},
  signal?: AbortSignal,
): Promise<AnalyticsOverviewResponse> {
  return apiRequest<AnalyticsOverviewResponse>("/v1/analytics/overview", {
    method: "GET",
    query: {
      period: query.period,
      integrationId: query.integrationId,
    },
    signal,
  });
}
