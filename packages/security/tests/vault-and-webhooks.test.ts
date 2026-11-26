import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { CredentialVault, verifyWebhookSignature } from "../src/index";

describe("CredentialVault (@openbase/security)", () => {
  const validHexKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("encrypts and decrypts payloads with unique IVs", () => {
    const vault = new CredentialVault(validHexKey);
    const payload = { token: "secret-token", accountId: "acc-1" };

    const encryptedA = vault.encrypt(payload);
    const encryptedB = vault.encrypt(payload);

    expect(encryptedA.iv).not.toBe(encryptedB.iv);
    expect(encryptedA.ciphertext).not.toBe(encryptedB.ciphertext);
    expect(vault.decrypt(encryptedA)).toEqual(payload);
    expect(vault.decrypt(encryptedB)).toEqual(payload);
  });

  it("rejects tampered ciphertext or invalid key lengths", () => {
    expect(() => new CredentialVault("too-short")).toThrow();

    const vault = new CredentialVault(validHexKey);
    const encrypted = vault.encrypt({ secret: "abc" });
    const tampered = {
      ...encrypted,
      ciphertext:
        (encrypted.ciphertext.startsWith("0") ? "1" : "0") +
        encrypted.ciphertext.slice(1),
    };
    expect(() => vault.decrypt(tampered)).toThrow();
  });
});

describe("verifyWebhookSignature (@openbase/security)", () => {
  it("verifies valid sha256 HMAC signatures with or without prefix", () => {
    const body = JSON.stringify({ event: "order.created" });
    const secret = "webhook-secret-key";
    const digest = createHmac("sha256", secret).update(body).digest("hex");

    expect(verifyWebhookSignature(body, digest, secret)).toBe(true);
    expect(verifyWebhookSignature(body, `sha256=${digest}`, secret)).toBe(true);
    expect(verifyWebhookSignature(body, "sha256=deadbeef", secret)).toBe(false);
    expect(verifyWebhookSignature(body, "", secret)).toBe(false);
  });
});
