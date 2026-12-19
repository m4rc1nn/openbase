import { createHash, timingSafeEqual } from "node:crypto";

export function sha256Hex(plaintext: string): string {
  return createHash("sha256").update(plaintext).digest("hex");
}

export function verifySha256Hash(
  plaintext: string,
  storedHash: string,
): boolean {
  if (!plaintext || !storedHash) {
    return false;
  }

  const computedHash = sha256Hex(plaintext);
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
