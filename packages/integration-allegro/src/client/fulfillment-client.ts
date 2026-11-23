import { AllegroBaseClient } from "./base-client.js";
import {
  allegroFulfillmentUpdateValidator,
  type AllegroFulfillmentStatus,
} from "../schemas/index.js";

export class AllegroFulfillmentClient {
  constructor(private readonly baseClient: AllegroBaseClient) {}

  async updateFulfillmentStatus(
    checkoutFormId: string,
    status: AllegroFulfillmentStatus,
  ): Promise<void> {
    allegroFulfillmentUpdateValidator.assert(
      { status },
      "Allegro fulfillment update payload",
    );

    const url = `${this.baseClient.baseUrl}/order/checkout-forms/${checkoutFormId}/fulfillment`;
    const response = await this.baseClient.fetch(url, {
      method: "PUT",
      headers: {
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify({ status }),
    });

    if (!response.ok) {
      throw new Error(
        `Failed to update Allegro fulfillment: ${response.status} ${response.statusText}`,
      );
    }
  }
}
