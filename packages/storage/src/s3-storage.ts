import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type {
  ObjectStorage,
  ObjectStreamResult,
  PutObjectInput,
  StoredObjectMetadata,
} from "./types";

export interface S3ObjectStorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
}

function isReadableStream(value: unknown): value is Readable {
  return value instanceof Readable;
}

async function toBuffer(body: Buffer | Readable): Promise<Buffer> {
  if (Buffer.isBuffer(body)) {
    return body;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: S3ObjectStorageConfig) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle ?? true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  async putObject(input: PutObjectInput): Promise<StoredObjectMetadata> {
    const buffer = await toBuffer(input.body);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: buffer,
        ContentType: input.contentType,
        ContentLength: buffer.byteLength,
        Metadata: input.metadata,
      }),
    );

    return {
      key: input.key,
      contentType: input.contentType,
      sizeBytes: buffer.byteLength,
    };
  }

  async getObjectStream(key: string): Promise<ObjectStreamResult | undefined> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );

      if (!response.Body) {
        return undefined;
      }

      let stream: Readable;
      if (isReadableStream(response.Body)) {
        stream = response.Body;
      } else if (typeof response.Body.transformToByteArray === "function") {
        const bytes = await response.Body.transformToByteArray();
        stream = Readable.from(Buffer.from(bytes));
      } else {
        return undefined;
      }

      return {
        stream,
        contentType: response.ContentType ?? "application/octet-stream",
        contentLength: response.ContentLength,
      };
    } catch (err: unknown) {
      if (
        typeof err === "object" &&
        err !== null &&
        "name" in err &&
        err.name === "NoSuchKey"
      ) {
        return undefined;
      }
      throw err;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
  }

  async getPresignedDownloadUrl(
    key: string,
    expiresInSeconds = 300,
  ): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
      { expiresIn: expiresInSeconds },
    );
  }
}
