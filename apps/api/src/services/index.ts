import type { DbClient } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import type { Env } from "../config/env";
import {
  createDrizzleApiKeysService,
  type ApiKeysService,
} from "./api-keys.service";
import {
  createDrizzleIntegrationsService,
  type IntegrationsService,
} from "./integrations.service";
import {
  createDrizzleOrdersService,
  type OrdersService,
} from "./orders.service";
import {
  createDrizzleShipmentsService,
  type ShipmentsService,
} from "./shipments.service";
import {
  createDrizzleWebhooksService,
  type WebhooksService,
} from "./webhooks.service";

export interface AppServices {
  apiKeys?: ApiKeysService;
  integrations?: IntegrationsService;
  orders?: OrdersService;
  shipments?: ShipmentsService;
  webhooks?: WebhooksService;
}

export function createAppServices(
  db: DbClient | undefined,
  env: Env,
  overrides: AppServices = {},
): AppServices {
  let cachedVault: CredentialVault | undefined;

  const getVault = (): CredentialVault => {
    if (cachedVault) {
      return cachedVault;
    }
    if (!env.OPENBASE_SECRET_KEY) {
      throw new Error(
        "OPENBASE_SECRET_KEY is required for credential encryption/decryption.",
      );
    }
    cachedVault = new CredentialVault(env.OPENBASE_SECRET_KEY);
    return cachedVault;
  };

  if (!db) {
    return { ...overrides };
  }

  return {
    apiKeys: overrides.apiKeys ?? createDrizzleApiKeysService(db),
    integrations:
      overrides.integrations ?? createDrizzleIntegrationsService(db, getVault),
    orders: overrides.orders ?? createDrizzleOrdersService(db),
    shipments:
      overrides.shipments ?? createDrizzleShipmentsService(db, getVault),
    webhooks: overrides.webhooks ?? createDrizzleWebhooksService(db, getVault),
  };
}

export type {
  ApiKeysService,
  IntegrationsService,
  OrdersService,
  ShipmentsService,
  WebhooksService,
};
