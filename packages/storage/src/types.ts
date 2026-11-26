import type { Readable } from "node:stream";

export interface PutObjectInput {
  key: string;
  body: Buffer | Readable;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface StoredObjectMetadata {
  key: string;
  contentType: string;
  sizeBytes: number;
}

export interface ObjectStreamResult {
  stream: Readable;
  contentType: string;
  contentLength?: number;
}

export interface ObjectStorage {
  putObject(input: PutObjectInput): Promise<StoredObjectMetadata>;
  getObjectStream(key: string): Promise<ObjectStreamResult | undefined>;
  deleteObject(key: string): Promise<void>;
  getPresignedDownloadUrl(
    key: string,
    expiresInSeconds?: number,
  ): Promise<string>;
}
