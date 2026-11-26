import { describe, it, expect, vi } from "vitest";
import { createHmac } from "node:crypto";
import { verifyWebhookSignature } from "@openbase/security";
import type { WebhooksService } from "../../../src/services/webhooks.service";
import { UnauthorizedError } from "../../../src/lib/errors/domain-errors";
import { createJwtTestContext } from "./test-helpers";

const INTEGRATION_ID = "550e8400-e29b-41d4-a716-446655440010";
const EVENT_ROW_ID = "550e8400-e29b-41d4-a716-446655440099";

describe("Webhooks POST /api/v1/webhooks/:provider/:integrationId", () => {
  it("verifies raw body HMAC signatures, rejects invalid signatures with 401, and deduplicates events", async () => {
    const ctx = await createJwtTestContext();
    const secret = "integration-specific-webhook-secret";
    const seen = new Set<string>();

    const service: WebhooksService = {
      ingestWebhook: vi.fn().mockImplementation(async (input) => {
        const sig = input.headers["x-allegro-signature"];
        if (
          typeof sig !== "string" ||
          !verifyWebhookSignature(input.rawBody, sig, secret)
        ) {
          throw new UnauthorizedError("Invalid webhook signature.");
        }
        const eventId = String(input.payload.id);
        if (seen.has(eventId)) {
          return { accepted: true, deduplicated: true, eventId: null };
        }
        seen.add(eventId);
        return { accepted: true, deduplicated: false, eventId: EVENT_ROW_ID };
      }),
    };

    const app = await ctx.createApp({ webhooks: service });
    const rawPayload = JSON.stringify({
      id: "ext-evt-1",
      type: "ORDER_CREATED",
    });
    const validSig = createHmac("sha256", secret)
      .update(rawPayload)
      .digest("hex");

    const badSigRes = await app.inject({
      method: "POST",
      url: `/api/v1/webhooks/allegro/${INTEGRATION_ID}`,
      headers: {
        "content-type": "application/json",
        "x-allegro-signature": "sha256=deadbeef",
      },
      payload: rawPayload,
    });
    expect(badSigRes.statusCode).toBe(401);
    expect(badSigRes.json().type).toBe("urn:problem-type:unauthorized");

    const firstRes = await app.inject({
      method: "POST",
      url: `/api/v1/webhooks/allegro/${INTEGRATION_ID}`,
      headers: {
        "content-type": "application/json",
        "x-allegro-signature": `sha256=${validSig}`,
      },
      payload: rawPayload,
    });
    expect(firstRes.statusCode).toBe(200);
    expect(firstRes.json()).toEqual({
      accepted: true,
      deduplicated: false,
      eventId: EVENT_ROW_ID,
    });

    const dupRes = await app.inject({
      method: "POST",
      url: `/api/v1/webhooks/allegro/${INTEGRATION_ID}`,
      headers: {
        "content-type": "application/json",
        "x-allegro-signature": `sha256=${validSig}`,
      },
      payload: rawPayload,
    });
    expect(dupRes.statusCode).toBe(200);
    expect(dupRes.json()).toEqual({
      accepted: true,
      deduplicated: true,
      eventId: null,
    });

    await app.close();
  });
});
