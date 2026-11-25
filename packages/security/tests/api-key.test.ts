import { describe, it, expect } from "vitest";
import {
  API_KEY_DEFAULT_PREFIX,
  generateApiKey,
  hashApiKey,
  verifyApiKeyHash,
} from "../src/index";

describe("@openbase/security api-key", () => {
  it("generates unique high-entropy API keys with prefix and SHA-256 hash", () => {
    const first = generateApiKey();
    const second = generateApiKey();

    expect(first.plaintextKey.startsWith(API_KEY_DEFAULT_PREFIX)).toBe(true);
    expect(first.plaintextKey.length).toBeGreaterThanOrEqual(
      API_KEY_DEFAULT_PREFIX.length + 43,
    );
    expect(first.keyPrefix).toBe(
      first.plaintextKey.slice(0, API_KEY_DEFAULT_PREFIX.length + 6),
    );
    expect(first.keyHash).toHaveLength(64);
    expect(first.plaintextKey).not.toBe(second.plaintextKey);
    expect(first.keyHash).not.toBe(second.keyHash);
  });

  it("supports custom prefixes", () => {
    const generated = generateApiKey("ob_test_");
    expect(generated.plaintextKey.startsWith("ob_test_")).toBe(true);
    expect(generated.keyPrefix.startsWith("ob_test_")).toBe(true);
  });

  it("verifies valid API keys against stored SHA-256 hash and rejects invalid ones", () => {
    const generated = generateApiKey();

    expect(verifyApiKeyHash(generated.plaintextKey, generated.keyHash)).toBe(
      true,
    );
    expect(
      verifyApiKeyHash(`${generated.plaintextKey}x`, generated.keyHash),
    ).toBe(false);
    expect(verifyApiKeyHash("", generated.keyHash)).toBe(false);
    expect(verifyApiKeyHash(generated.plaintextKey, "invalid-hash")).toBe(
      false,
    );
    expect(hashApiKey(generated.plaintextKey)).toBe(generated.keyHash);
  });
});
