import { InPostBaseClient, type InPostClientConfig } from "./base-client";
import { InPostPointsClient } from "./points-client";
import { InPostShipmentsClient } from "./shipments-client";
import { InPostTrackingClient } from "./tracking-client";

export * from "./base-client";
export * from "./points-client";
export * from "./shipments-client";
export * from "./tracking-client";

export class InPostClient {
  readonly base: InPostBaseClient;
  readonly points: InPostPointsClient;
  readonly shipments: InPostShipmentsClient;
  readonly tracking: InPostTrackingClient;

  constructor(config: InPostClientConfig) {
    this.base = new InPostBaseClient(config);
    this.points = new InPostPointsClient(this.base);
    this.shipments = new InPostShipmentsClient(this.base);
    this.tracking = new InPostTrackingClient(this.base);
  }

  destroy(): void {
    this.base.destroy();
  }
}
