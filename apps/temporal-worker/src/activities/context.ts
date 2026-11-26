import type { DbClient } from "@openbase/database";
import { createDb } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import {
  type IntegrationRegistry,
  defaultRegistry,
} from "@openbase/integrations-core";
import { AllegroMarketplaceAdapter } from "@openbase/integration-allegro";
import { InPostCourierAdapter } from "@openbase/integration-inpost";
import { loadEnv } from "../config/env";

export interface ActivityContext {
  db?: DbClient;
  vault?: CredentialVault;
  registry?: IntegrationRegistry;
}

let activeContext: ActivityContext | null = null;

export function setActivityContext(context: ActivityContext): void {
  activeContext = context;
}

export function resetActivityContext(): void {
  activeContext = null;
}

export async function closeActivityContext(): Promise<void> {
  if (activeContext?.db) {
    await activeContext.db.close();
  }
  activeContext = null;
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

  const registry = defaultRegistry;

  if (!registry.getMarketplace("ALLEGRO")) {
    registry.registerMarketplace(new AllegroMarketplaceAdapter());
  }
  if (!registry.getCourier("INPOST")) {
    registry.registerCourier(new InPostCourierAdapter());
  }

  activeContext = {
    db,
    vault,
    registry,
  };

  return activeContext;
}
