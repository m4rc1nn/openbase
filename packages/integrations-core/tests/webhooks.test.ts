import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { verifyWebhookSignature } from "../src/security/webhooks.js";

describe("verifyWebhookSignature (HMAC-SHA256)", () => {
  const secret = "inpost_webhook_shared_secret_778899";
  const rawPayload = JSON.stringify({
    event: "shipment.status_changed",
    trackingNumber: "628000123456789",
    status: "delivered",
  });

  it("verifies a valid HMAC-SHA256 signature", () => {
    const validSignature = createHmac("sha256", secret)
      .update(Buffer.from(rawPayload, "utf8"))
      .digest("hex");

    expect(verifyWebhookSignature(rawPayload, validSignature, secret)).toBe(
      true,
    );
  });

  it("verifies signature with 'sha256=' prefix", () => {
    const validSignature = createHmac("sha256", secret)
      .update(Buffer.from(rawPayload, "utf8"))
      .digest("hex");

    const header = `sha256=${validSignature}`;
    expect(verifyWebhookSignature(rawPayload, header, secret)).toBe(true);
  });

  it("rejects tampered request payload", () => {
    const validSignature = createHmac("sha256", secret)
      .update(Buffer.from(rawPayload, "utf8"))
      .digest("hex");

    const tamperedPayload = rawPayload.replace("delivered", "returned");
    expect(
      verifyWebhookSignature(tamperedPayload, validSignature, secret),
    ).toBe(false);
  });

  it("rejects invalid signature string", () => {
    const invalidSignature = "invalid_signature_hex_1234567890abcdef123456";
    expect(verifyWebhookSignature(rawPayload, invalidSignature, secret)).toBe(
      false,
    );
  });

  it("rejects wrong secret", () => {
    const validSignature = createHmac("sha256", secret)
      .update(Buffer.from(rawPayload, "utf8"))
      .digest("hex");

    expect(
      verifyWebhookSignature(rawPayload, validSignature, "wrong_secret_key"),
    ).toBe(false);
  });

  it("rejects missing signature or missing secret", () => {
    expect(verifyWebhookSignature(rawPayload, "", secret)).toBe(false);
    expect(verifyWebhookSignature(rawPayload, "some-sig", "")).toBe(false);
  });
});
