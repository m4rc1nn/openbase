import { randomBytes } from "node:crypto";

let lastTimestampMs = 0;
let lastSequence = 0;

/**
 * Generates a monotonically sortable RFC 9562 UUIDv7 identifier.
 * Layout: 48-bit Unix ms timestamp | 4-bit version (7) | 12-bit monotonic sequence | 2-bit variant (10) | 62-bit random.
 */
export function generateUuidV7(): string {
  const now = Date.now();
  const bytes = randomBytes(16);

  let timestampMs = now;
  if (timestampMs <= lastTimestampMs) {
    timestampMs = lastTimestampMs;
    lastSequence = (lastSequence + 1) & 0x0fff;
    if (lastSequence === 0) {
      timestampMs += 1;
      lastTimestampMs = timestampMs;
    }
  } else {
    lastTimestampMs = timestampMs;
    const randA = (((bytes[6] ?? 0) & 0x0f) << 8) | (bytes[7] ?? 0);
    lastSequence = randA & 0x0fff;
  }

  // 48-bit big-endian Unix timestamp in milliseconds
  bytes[0] = Math.floor(timestampMs / 0x10000000000) & 0xff;
  bytes[1] = Math.floor(timestampMs / 0x100000000) & 0xff;
  bytes[2] = (timestampMs >>> 24) & 0xff;
  bytes[3] = (timestampMs >>> 16) & 0xff;
  bytes[4] = (timestampMs >>> 8) & 0xff;
  bytes[5] = timestampMs & 0xff;

  // 4-bit version (0111 = 7) + 12-bit monotonic sequence
  bytes[6] = 0x70 | ((lastSequence >>> 8) & 0x0f);
  bytes[7] = lastSequence & 0xff;

  // 2-bit RFC 4122/9562 variant (10)
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const UUID_V7_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidV7(value: string): boolean {
  return UUID_V7_REGEX.test(value);
}
