import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { CredentialVault } from "../src/security/vault.js";

describe("CredentialVault (AES-256-GCM Envelope Encryption)", () => {
  const validHexKey = randomBytes(32).toString("hex");

  it("successfully encrypts and decrypts sensitive credential records", () => {
    const vault = new CredentialVault(validHexKey);
    const secretPayload = {
      clientId: "allegro-client-123",
      clientSecret: "very-secret-key-456",
      refreshToken: "refresh-token-xyz",
      apiKey: "courier-live-key",
    };

    const encrypted = vault.encrypt(secretPayload);
    expect(encrypted.ciphertext).toBeDefined();
    expect(encrypted.iv).toHaveLength(24); // 12 bytes = 24 hex chars
    expect(encrypted.tag).toHaveLength(32); // 16 bytes = 32 hex chars

    const decrypted = vault.decrypt<typeof secretPayload>(encrypted);
    expect(decrypted).toEqual(secretPayload);
  });

  it("produces unique IVs and ciphertexts for identical plaintext inputs", () => {
    const vault = new CredentialVault(validHexKey);
    const payload = { token: "same-static-token" };

    const first = vault.encrypt(payload);
    const second = vault.encrypt(payload);

    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it("throws an error when key is not 32 bytes (256 bits)", () => {
    expect(() => new CredentialVault("too-short-key")).toThrow(
      "CredentialVault master key must be exactly 32 bytes",
    );
  });

  it("throws authentication error when ciphertext is tampered", () => {
    const vault = new CredentialVault(validHexKey);
    const encrypted = vault.encrypt({ token: "original" });

    // Tamper with first character of ciphertext
    const tamperedCiphertext =
      (encrypted.ciphertext[0] === "a" ? "b" : "a") +
      encrypted.ciphertext.slice(1);

    expect(() =>
      vault.decrypt({
        ...encrypted,
        ciphertext: tamperedCiphertext,
      }),
    ).toThrow();
  });

  it("throws authentication error when IV is tampered", () => {
    const vault = new CredentialVault(validHexKey);
    const encrypted = vault.encrypt({ token: "original" });

    const tamperedIv =
      (encrypted.iv[0] === "1" ? "2" : "1") + encrypted.iv.slice(1);

    expect(() =>
      vault.decrypt({
        ...encrypted,
        iv: tamperedIv,
      }),
    ).toThrow();
  });

  it("throws authentication error when auth tag is tampered", () => {
    const vault = new CredentialVault(validHexKey);
    const encrypted = vault.encrypt({ token: "original" });

    const tamperedTag =
      (encrypted.tag[0] === "0" ? "1" : "0") + encrypted.tag.slice(1);

    expect(() =>
      vault.decrypt({
        ...encrypted,
        tag: tamperedTag,
      }),
    ).toThrow();
  });
});
