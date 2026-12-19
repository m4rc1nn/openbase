import { randomBytes } from "node:crypto";
import { sha256Hex, verifySha256Hash } from "./sha256";

export const API_KEY_DEFAULT_PREFIX = "ob_live_";

export interface GeneratedApiKey {
  plaintextKey: string;
  keyPrefix: string;
  keyHash: string;
}

export function hashApiKey(plaintextKey: string): string {
  return sha256Hex(plaintextKey);
}

export function generateApiKey(
  prefix: string = API_KEY_DEFAULT_PREFIX,
): GeneratedApiKey {
  const entropy = randomBytes(32).toString("base64url");
  const plaintextKey = `${prefix}${entropy}`;
  const keyPrefix = plaintextKey.slice(
    0,
    Math.min(plaintextKey.length, prefix.length + 6),
  );
  const keyHash = hashApiKey(plaintextKey);

  return {
    plaintextKey,
    keyPrefix,
    keyHash,
  };
}

export function verifyApiKeyHash(
  plaintextKey: string,
  storedHash: string,
): boolean {
  return verifySha256Hash(plaintextKey, storedHash);
}
