import { AllegroBaseClient } from "./base-client.js";
import {
  allegroOfferQuantityCommandValidator,
  type AllegroOfferQuantityCommand,
} from "../schemas/index.js";

export class AllegroInventoryClient {
  constructor(private readonly baseClient: AllegroBaseClient) {}

  async changeOfferQuantity(
    offerId: string,
    newQuantity: number,
  ): Promise<void> {
    const commandId = crypto.randomUUID();
    const url = `${this.baseClient.baseUrl}/sale/offer-quantity-change-commands/${commandId}`;

    const command: AllegroOfferQuantityCommand = {
      modification: {
        changeType: "FIXED",
        value: newQuantity,
      },
      offerCriteria: [
        {
          offers: [{ id: offerId }],
          type: "CONTAINS_OFFERS",
        },
      ],
    };

    allegroOfferQuantityCommandValidator.assert(
      command,
      "Allegro offer quantity command",
    );

    const response = await this.baseClient.fetch(url, {
      method: "PUT",
      headers: {
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify(command),
    });

    if (!response.ok) {
      throw new Error(
        `Failed to change offer quantity: ${response.status} ${response.statusText}`,
      );
    }
  }
}
