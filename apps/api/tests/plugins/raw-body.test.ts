import { describe, it, expect } from "vitest";
import { buildApp } from "../../src/app";
import { loadEnv } from "../../src/config/env";

describe("Raw Body Plugin", () => {
  it("preserves exact raw body Buffer on opted-in routes", async () => {
    const app = await buildApp({ env: loadEnv({ NODE_ENV: "test" }) });

    app.post(
      "/webhooks/test",
      { config: { rawBody: true } },
      async (request) => ({
        isBuffer: Buffer.isBuffer(request.rawBody),
        rawText: request.rawBody?.toString("utf8"),
      }),
    );

    const exactPayload = '{"event":"ORDER_CREATED",  "id": "123"}';
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/test",
      headers: { "content-type": "application/json" },
      payload: exactPayload,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      isBuffer: true,
      rawText: exactPayload,
    });

    await app.close();
  });
});
