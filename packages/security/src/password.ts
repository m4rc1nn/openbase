import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

const SCRYPT_N = 65_536;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAXMEM = 128 * 1024 * 1024;
const SALT_LENGTH = 16;

const DUMMY_SALT_HEX = "000102030405060708090a0b0c0d0e0f";
const DUMMY_KEY_HEX = "00".repeat(SCRYPT_KEY_LENGTH);
const DUMMY_PASSWORD_HASH = `scrypt$N=${SCRYPT_N}$r=${SCRYPT_R}$p=${SCRYPT_P}$${DUMMY_SALT_HEX}$${DUMMY_KEY_HEX}`;

function deriveScryptKey(
  password: string,
  salt: Buffer,
  params: { N: number; r: number; p: number; keyLength: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      params.keyLength,
      {
        N: params.N,
        r: params.r,
        p: params.p,
        maxmem: SCRYPT_MAXMEM,
      },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

interface ParsedScryptHash {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  expectedKey: Buffer;
}

function parseScryptHash(storedHash: string): ParsedScryptHash | undefined {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    return undefined;
  }

  const nPart = parts[1];
  const rPart = parts[2];
  const pPart = parts[3];
  const saltHex = parts[4];
  const keyHex = parts[5];

  if (
    !nPart?.startsWith("N=") ||
    !rPart?.startsWith("r=") ||
    !pPart?.startsWith("p=") ||
    !saltHex ||
    !keyHex
  ) {
    return undefined;
  }

  const N = Number.parseInt(nPart.slice(2), 10);
  const r = Number.parseInt(rPart.slice(2), 10);
  const p = Number.parseInt(pPart.slice(2), 10);

  if (
    !Number.isInteger(N) ||
    N < 16_384 ||
    N > 262_144 ||
    (N & (N - 1)) !== 0 ||
    !Number.isInteger(r) ||
    r < 1 ||
    r > 32 ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > 16
  ) {
    return undefined;
  }

  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(keyHex)) {
    return undefined;
  }

  const salt = Buffer.from(saltHex, "hex");
  const expectedKey = Buffer.from(keyHex, "hex");
  if (salt.length < 16 || expectedKey.length < 32) {
    return undefined;
  }

  return { N, r, p, salt, expectedKey };
}

export async function hashPassword(password: string): Promise<string> {
  if (
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new Error(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }

  const salt = randomBytes(SALT_LENGTH);
  const derivedKey = await deriveScryptKey(password, salt, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    keyLength: SCRYPT_KEY_LENGTH,
  });

  return `scrypt$N=${SCRYPT_N}$r=${SCRYPT_R}$p=${SCRYPT_P}$${salt.toString("hex")}$${derivedKey.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string | null | undefined,
): Promise<boolean> {
  const parsed = storedHash ? parseScryptHash(storedHash) : undefined;
  const target = parsed ?? parseScryptHash(DUMMY_PASSWORD_HASH);
  if (!target) {
    return false;
  }

  const safePassword =
    password.length > MAX_PASSWORD_LENGTH
      ? password.slice(0, MAX_PASSWORD_LENGTH)
      : password;

  const derived = await deriveScryptKey(safePassword, target.salt, {
    N: target.N,
    r: target.r,
    p: target.p,
    keyLength: target.expectedKey.length,
  });

  if (
    !parsed ||
    password.length === 0 ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return false;
  }

  return timingSafeEqual(derived, parsed.expectedKey);
}
