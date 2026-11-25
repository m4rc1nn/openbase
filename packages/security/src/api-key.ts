import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const API_KEY_DEFAULT_PREFIX = "ob_live_";

export interface GeneratedApiKey {
  plaintextKey: string;
  keyPrefix: string;
  keyHash: string;
}

export function hashApiKey(plaintextKey: string): string {
  return createHash("sha256").update(plaintextKey).digest("hex");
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
  if (!plaintextKey || !storedHash) {
    return false;
  }

  const computedHash = hashApiKey(plaintextKey);
  const computedBuffer = Buffer.from(computedHash, "hex");
  const storedBuffer = Buffer.from(storedHash, "hex");

  if (
    computedBuffer.length !== 32 ||
    storedBuffer.length !== computedBuffer.length
  ) {
    return false;
  }

  return timingSafeEqual(computedBuffer, storedBuffer);
}
