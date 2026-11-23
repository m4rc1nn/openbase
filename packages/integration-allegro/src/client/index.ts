import { AllegroBaseClient, type AllegroClientConfig } from "./base-client.js";
import { AllegroOrdersClient } from "./orders-client.js";
import { AllegroInventoryClient } from "./inventory-client.js";
import { AllegroFulfillmentClient } from "./fulfillment-client.js";

export * from "./base-client.js";
export * from "./orders-client.js";
export * from "./inventory-client.js";
export * from "./fulfillment-client.js";

export class AllegroClient {
  readonly base: AllegroBaseClient;
  readonly orders: AllegroOrdersClient;
  readonly inventory: AllegroInventoryClient;
  readonly fulfillment: AllegroFulfillmentClient;

  constructor(config: AllegroClientConfig) {
    this.base = new AllegroBaseClient(config);
    this.orders = new AllegroOrdersClient(this.base);
    this.inventory = new AllegroInventoryClient(this.base);
    this.fulfillment = new AllegroFulfillmentClient(this.base);
  }

  destroy(): void {
    this.base.destroy();
  }
}
