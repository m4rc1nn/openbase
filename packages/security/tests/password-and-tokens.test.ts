import { describe, it, expect } from "vitest";
import {
  hashPassword,
  verifyPassword,
  generateOpaqueToken,
  hashOpaqueToken,
  verifyOpaqueTokenHash,
  SESSION_TOKEN_PREFIX,
  RESET_TOKEN_PREFIX,
} from "../src/index";

describe("@openbase/security password hashing", () => {
  it("hashes and verifies valid passwords with unique random salts", async () => {
    const hashA = await hashPassword("correct-horse-battery-staple");
    const hashB = await hashPassword("correct-horse-battery-staple");

    expect(hashA).not.toBe(hashB);
    expect(hashA.startsWith("scrypt$N=65536$r=8$p=1$")).toBe(true);
    expect(await verifyPassword("correct-horse-battery-staple", hashA)).toBe(
      true,
    );
    expect(await verifyPassword("wrong-horse-battery-staple", hashA)).toBe(
      false,
    );
  }, 30_000);

  it("rejects passwords outside policy bounds", async () => {
    await expect(hashPassword("short")).rejects.toThrow(/between 12 and 128/i);
    await expect(hashPassword("a".repeat(129))).rejects.toThrow(
      /between 12 and 128/i,
    );
  });

  it("handles null, undefined, or malformed stored hashes safely", async () => {
    expect(await verifyPassword("any-password-1234", null)).toBe(false);
    expect(await verifyPassword("any-password-1234", undefined)).toBe(false);
    expect(await verifyPassword("any-password-1234", "invalid-format")).toBe(
      false,
    );
    expect(
      await verifyPassword("", await hashPassword("valid-password-1234")),
    ).toBe(false);
  }, 30_000);
});

describe("@openbase/security opaque tokens", () => {
  it("generates high-entropy session and reset tokens with timing-safe verification", () => {
    const session = generateOpaqueToken(SESSION_TOKEN_PREFIX);
    const reset = generateOpaqueToken(RESET_TOKEN_PREFIX);

    expect(session.plaintextToken.startsWith(SESSION_TOKEN_PREFIX)).toBe(true);
    expect(reset.plaintextToken.startsWith(RESET_TOKEN_PREFIX)).toBe(true);
    expect(session.tokenHash).toBe(hashOpaqueToken(session.plaintextToken));
    expect(
      verifyOpaqueTokenHash(session.plaintextToken, session.tokenHash),
    ).toBe(true);
    expect(verifyOpaqueTokenHash(reset.plaintextToken, session.tokenHash)).toBe(
      false,
    );
    expect(verifyOpaqueTokenHash("", session.tokenHash)).toBe(false);
  });
});
