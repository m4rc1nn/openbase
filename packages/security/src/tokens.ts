import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_TOKEN_PREFIX = "ob_ses_";
export const RESET_TOKEN_PREFIX = "ob_rst_";

export interface GeneratedOpaqueToken {
  plaintextToken: string;
  tokenHash: string;
}

export function hashOpaqueToken(plaintextToken: string): string {
  return createHash("sha256").update(plaintextToken).digest("hex");
}

export function generateOpaqueToken(
  prefix: string = SESSION_TOKEN_PREFIX,
): GeneratedOpaqueToken {
  const entropy = randomBytes(32).toString("base64url");
  const plaintextToken = `${prefix}${entropy}`;
  const tokenHash = hashOpaqueToken(plaintextToken);

  return {
    plaintextToken,
    tokenHash,
  };
}

export function verifyOpaqueTokenHash(
  plaintextToken: string,
  storedHash: string,
): boolean {
  if (!plaintextToken || !storedHash) {
    return false;
  }

  const computedHash = hashOpaqueToken(plaintextToken);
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
