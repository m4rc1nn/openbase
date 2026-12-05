import { AllegroBaseClient, type AllegroClientConfig } from "./base-client";
import { AllegroOrdersClient } from "./orders-client";
import { AllegroInventoryClient } from "./inventory-client";
import { AllegroFulfillmentClient } from "./fulfillment-client";
import { AllegroOffersClient } from "./offers-client";
import { AllegroShipmentsClient } from "./shipments-client";

export * from "./base-client";
export * from "./errors";
export * from "./orders-client";
export * from "./inventory-client";
export * from "./fulfillment-client";
export * from "./offers-client";
export * from "./shipments-client";
export * from "./oauth";

export class AllegroClient {
  readonly base: AllegroBaseClient;
  readonly orders: AllegroOrdersClient;
  readonly inventory: AllegroInventoryClient;
  readonly fulfillment: AllegroFulfillmentClient;
  readonly offers: AllegroOffersClient;
  readonly shipments: AllegroShipmentsClient;

  constructor(config: AllegroClientConfig) {
    this.base = new AllegroBaseClient(config);
    this.orders = new AllegroOrdersClient(this.base);
    this.inventory = new AllegroInventoryClient(this.base);
    this.fulfillment = new AllegroFulfillmentClient(this.base);
    this.offers = new AllegroOffersClient(this.base);
    this.shipments = new AllegroShipmentsClient(this.base);
  }

  destroy(): void {
    this.base.destroy();
  }
}
