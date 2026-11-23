import { InPostBaseClient, type InPostClientConfig } from "./base-client.js";
import { InPostPointsClient } from "./points-client.js";
import { InPostShipmentsClient } from "./shipments-client.js";
import { InPostTrackingClient } from "./tracking-client.js";

export * from "./base-client.js";
export * from "./points-client.js";
export * from "./shipments-client.js";
export * from "./tracking-client.js";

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
