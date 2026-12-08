import type { Client } from "@temporalio/client";
import type { DbClient } from "@openbase/database";
import { createDb } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import {
  InMemoryObjectStorage,
  S3ObjectStorage,
  type ObjectStorage,
} from "@openbase/storage";
import {
  type IntegrationRegistry,
  defaultRegistry,
} from "@openbase/integrations-core";
import {
  AllegroMarketplaceAdapter,
  AllegroWzaCourierAdapter,
} from "@openbase/integration-allegro";
import { InPostCourierAdapter } from "@openbase/integration-inpost";
import { loadEnv } from "../config/env";
import { createTemporalClient } from "../client";

export interface ActivityContext {
  db?: DbClient;
  vault?: CredentialVault;
  registry: IntegrationRegistry;
  storage: ObjectStorage;
  getTemporalClient?: () => Promise<Client>;
}

let activeContext: ActivityContext | null = null;
let sharedTemporalClientPromise: Promise<Client> | null = null;

export function setActivityContext(context: ActivityContext): void {
  activeContext = context;
}

export function resetActivityContext(): void {
  activeContext = null;
  sharedTemporalClientPromise = null;
}

export async function closeActivityContext(): Promise<void> {
  if (sharedTemporalClientPromise) {
    const pending = sharedTemporalClientPromise;
    sharedTemporalClientPromise = null;
    const client = await pending.catch(() => null);
    if (client) {
      await client.connection?.close?.().catch(() => undefined);
    }
  }
  if (activeContext?.db) {
    await activeContext.db.close();
  }
  activeContext = null;
}

async function getSharedTemporalClient(): Promise<Client> {
  if (!sharedTemporalClientPromise) {
    sharedTemporalClientPromise = createTemporalClient().catch(
      (err: unknown) => {
        sharedTemporalClientPromise = null;
        throw err;
      },
    );
  }
  return sharedTemporalClientPromise;
}

export function getActivityContext(): ActivityContext {
  if (activeContext) {
    return activeContext;
  }

  const env = loadEnv();
  let db: DbClient | undefined;
  if (env.DATABASE_URL) {
    db = createDb(env.DATABASE_URL);
  }

  let vault: CredentialVault | undefined;
  if (env.OPENBASE_SECRET_KEY) {
    vault = new CredentialVault(env.OPENBASE_SECRET_KEY);
  }

  const s3Endpoint = env.S3_ENDPOINT;
  const s3AccessKey = env.S3_ACCESS_KEY;
  const s3SecretKey = env.S3_SECRET_KEY;
  if (
    env.NODE_ENV === "production" &&
    (!s3Endpoint || !s3AccessKey || !s3SecretKey)
  ) {
    throw new Error(
      "S3_ENDPOINT, S3_ACCESS_KEY, and S3_SECRET_KEY are required in production.",
    );
  }

  const storage: ObjectStorage =
    s3Endpoint && s3AccessKey && s3SecretKey
      ? new S3ObjectStorage({
          endpoint: s3Endpoint,
          region: env.S3_REGION,
          bucket: env.S3_BUCKET,
          accessKeyId: s3AccessKey,
          secretAccessKey: s3SecretKey,
        })
      : new InMemoryObjectStorage();

  const registry = defaultRegistry;

  if (!registry.getMarketplace("ALLEGRO")) {
    registry.registerMarketplace(new AllegroMarketplaceAdapter());
  }
  if (!registry.getCourier("INPOST")) {
    registry.registerCourier(new InPostCourierAdapter());
  }
  if (!registry.getCourier("ALLEGRO_WZA")) {
    registry.registerCourier(new AllegroWzaCourierAdapter());
  }

  activeContext = {
    db,
    vault,
    registry,
    storage,
    getTemporalClient: () => getSharedTemporalClient(),
  };

  return activeContext;
}
