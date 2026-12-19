import { randomBytes } from "node:crypto";
import { sha256Hex, verifySha256Hash } from "./sha256";

export const SESSION_TOKEN_PREFIX = "ob_ses_";
export const RESET_TOKEN_PREFIX = "ob_rst_";

export interface GeneratedOpaqueToken {
  plaintextToken: string;
  tokenHash: string;
}

export function hashOpaqueToken(plaintextToken: string): string {
  return sha256Hex(plaintextToken);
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
  return verifySha256Hash(plaintextToken, storedHash);
}
