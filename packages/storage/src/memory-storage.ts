import { Readable } from "node:stream";
import type {
  ObjectStorage,
  ObjectStreamResult,
  PutObjectInput,
  StoredObjectMetadata,
} from "./types";

interface StoredEntry {
  buffer: Buffer;
  contentType: string;
}

export class InMemoryObjectStorage implements ObjectStorage {
  private readonly objects = new Map<string, StoredEntry>();

  async putObject(input: PutObjectInput): Promise<StoredObjectMetadata> {
    let buffer: Buffer;
    if (Buffer.isBuffer(input.body)) {
      buffer = input.body;
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of input.body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      buffer = Buffer.concat(chunks);
    }

    this.objects.set(input.key, {
      buffer,
      contentType: input.contentType,
    });

    return {
      key: input.key,
      contentType: input.contentType,
      sizeBytes: buffer.byteLength,
    };
  }

  async getObjectStream(key: string): Promise<ObjectStreamResult | undefined> {
    const entry = this.objects.get(key);
    if (!entry) {
      return undefined;
    }
    return {
      stream: Readable.from(entry.buffer),
      contentType: entry.contentType,
      contentLength: entry.buffer.byteLength,
    };
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async getPresignedDownloadUrl(
    key: string,
    expiresInSeconds = 300,
  ): Promise<string> {
    return `memory://storage/${encodeURIComponent(key)}?expires=${expiresInSeconds}`;
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  size(): number {
    return this.objects.size;
  }
}
