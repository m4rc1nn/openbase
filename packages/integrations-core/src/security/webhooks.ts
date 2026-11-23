import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) {
    return false;
  }

  const payload = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(rawBody, "utf8");
  const computedHmac = createHmac("sha256", secret)
    .update(payload)
    .digest("hex");

  // Normalize header: strip common prefixes like "sha256=" if present
  const normalizedHeader = signatureHeader.startsWith("sha256=")
    ? signatureHeader.slice(7)
    : signatureHeader;

  const expected = Buffer.from(normalizedHeader.trim().toLowerCase(), "utf8");
  const actual = Buffer.from(computedHmac.toLowerCase(), "utf8");

  if (expected.length !== actual.length) {
    return false;
  }

  return timingSafeEqual(expected, actual);
}
