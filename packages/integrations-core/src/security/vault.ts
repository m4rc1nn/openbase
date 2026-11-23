import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { EncryptedCredentialsDto } from "@openbase/contracts";

export class CredentialVault {
  private readonly algorithm = "aes-256-gcm";
  private readonly key: Buffer;

  constructor(secretKey: string | Buffer) {
    if (typeof secretKey === "string") {
      // If 64 hex characters (32 bytes), parse as hex; otherwise parse as utf8
      if (/^[0-9a-fA-F]{64}$/.test(secretKey)) {
        this.key = Buffer.from(secretKey, "hex");
      } else {
        const buf = Buffer.from(secretKey, "utf8");
        if (buf.length !== 32) {
          throw new Error(
            `CredentialVault master key must be exactly 32 bytes (256 bits). Received ${buf.length} bytes.`,
          );
        }
        this.key = buf;
      }
    } else {
      if (secretKey.length !== 32) {
        throw new Error(
          `CredentialVault master key buffer must be exactly 32 bytes (256 bits). Received ${secretKey.length} bytes.`,
        );
      }
      this.key = secretKey;
    }
  }

  encrypt(data: Record<string, unknown>): EncryptedCredentialsDto {
    const iv = randomBytes(12);
    const cipher = createCipheriv(this.algorithm, this.key, iv);

    const plaintext = JSON.stringify(data);
    let ciphertext = cipher.update(plaintext, "utf8", "hex");
    ciphertext += cipher.final("hex");
    const tag = cipher.getAuthTag().toString("hex");

    return {
      ciphertext,
      iv: iv.toString("hex"),
      tag,
    };
  }

  decrypt<T = Record<string, unknown>>(encrypted: EncryptedCredentialsDto): T {
    const iv = Buffer.from(encrypted.iv, "hex");
    const tag = Buffer.from(encrypted.tag, "hex");

    const decipher = createDecipheriv(this.algorithm, this.key, iv);
    decipher.setAuthTag(tag);

    let decrypted = decipher.update(encrypted.ciphertext, "hex", "utf8");
    decrypted += decipher.final("utf8");

    return JSON.parse(decrypted) as T;
  }
}
