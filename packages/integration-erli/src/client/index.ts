import { ErliBaseClient, type ErliClientConfig } from "./base-client";
import { ErliFulfillmentClient } from "./fulfillment-client";
import { ErliOrdersClient } from "./orders-client";
import { ErliProductsClient } from "./products-client";
import { ErliShippingClient } from "./shipping-client";
import { ErliShopClient } from "./shop-client";

export * from "./base-client";
export * from "./errors";
export * from "./shop-client";
export * from "./orders-client";
export * from "./products-client";
export * from "./fulfillment-client";
export * from "./shipping-client";

export class ErliClient {
  readonly base: ErliBaseClient;
  readonly shop: ErliShopClient;
  readonly orders: ErliOrdersClient;
  readonly products: ErliProductsClient;
  readonly fulfillment: ErliFulfillmentClient;
  readonly shipping: ErliShippingClient;

  constructor(config: ErliClientConfig) {
    this.base = new ErliBaseClient(config);
    this.shop = new ErliShopClient(this.base);
    this.orders = new ErliOrdersClient(this.base);
    this.products = new ErliProductsClient(this.base);
    this.fulfillment = new ErliFulfillmentClient(this.base);
    this.shipping = new ErliShippingClient(this.base, {
      fetcher: config.fetcher,
    });
  }

  destroy(): void {
    this.base.destroy();
  }
}
