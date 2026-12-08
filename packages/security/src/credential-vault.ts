import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { EncryptedCredentialsDto } from "@openbase/contracts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class CredentialVault {
  private readonly algorithm = "aes-256-gcm";
  private readonly key: Buffer;

  constructor(secretKey: string | Buffer) {
    if (typeof secretKey === "string") {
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
      this.key = Buffer.from(secretKey);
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

  decrypt(encrypted: EncryptedCredentialsDto): Record<string, unknown> {
    if (!/^[0-9a-fA-F]{24}$/.test(encrypted.iv)) {
      throw new Error("Invalid credential IV: expected 12-byte hex string.");
    }
    if (!/^[0-9a-fA-F]{32}$/.test(encrypted.tag)) {
      throw new Error(
        "Invalid credential auth tag: expected 16-byte hex string.",
      );
    }
    if (!/^(?:[0-9a-fA-F]{2})*$/.test(encrypted.ciphertext)) {
      throw new Error(
        "Invalid credential ciphertext: expected even-length hex string.",
      );
    }

    const iv = Buffer.from(encrypted.iv, "hex");
    const tag = Buffer.from(encrypted.tag, "hex");

    const decipher = createDecipheriv(this.algorithm, this.key, iv, {
      authTagLength: 16,
    });
    decipher.setAuthTag(tag);

    let decrypted = decipher.update(encrypted.ciphertext, "hex", "utf8");
    decrypted += decipher.final("utf8");

    const parsed: unknown = JSON.parse(decrypted);
    if (!isRecord(parsed)) {
      throw new Error("Decrypted credential payload must be a JSON object.");
    }

    return parsed;
  }
}
