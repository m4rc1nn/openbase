import type { TrackingStatus } from "@openbase/contracts";
import type { InPostTrackingResponse } from "../schemas/index.js";

export function mapInPostTrackingToStatus(
  response: InPostTrackingResponse,
): TrackingStatus {
  const isDelivered = response.status === "delivered";
  const latestDetail =
    response.tracking_details[response.tracking_details.length - 1];

  return {
    trackingNumber: response.tracking_number,
    status: response.status,
    statusDescription: latestDetail?.description,
    timestamp: latestDetail?.datetime || new Date().toISOString(),
    location: latestDetail?.agency,
    isDelivered,
  };
}
