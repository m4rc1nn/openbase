import { erliShopMeValidator, type ErliShopMe } from "../schemas/index";
import type { ErliBaseClient } from "./base-client";
import { throwIfErliErrorResponse } from "./errors";

export class ErliShopClient {
  constructor(private readonly base: ErliBaseClient) {}

  async getMe(): Promise<ErliShopMe> {
    const response = await this.base.fetch(`${this.base.baseUrl}/me`, {
      method: "GET",
    });
    await throwIfErliErrorResponse(response, "getMe");
    const raw: unknown = await response.json();
    return erliShopMeValidator.parse(raw, "GET /me");
  }
}
