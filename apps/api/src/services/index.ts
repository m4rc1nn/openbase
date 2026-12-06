import { defaultRegistry } from "@openbase/integrations-core";
import { AllegroWzaCourierAdapter } from "@openbase/integration-allegro";
import type { DbClient } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import {
  InMemoryObjectStorage,
  S3ObjectStorage,
  type ObjectStorage,
} from "@openbase/storage";
import type { Env } from "../config/env";
import type { TemporalWorkflowInspector } from "../lib/temporal-status";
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
import {
  createDrizzleProductsService,
  type ProductsService,
} from "./products.service";
import {
  createDrizzleInventoryService,
  type InventoryService,
} from "./inventory.service";
import {
  createDrizzleImportRunsService,
  type ImportRunsService,
} from "./import-runs.service";
import {
  createDrizzleMarketplaceOffersService,
  type MarketplaceOffersService,
} from "./marketplace-offers.service";
import { createDrizzleSetupService, type SetupService } from "./setup.service";
import { createDrizzleAuthService, type AuthService } from "./auth.service";
import { createDrizzleUsersService, type UsersService } from "./users.service";

export interface AppServices {
  setup?: SetupService;
  auth?: AuthService;
  users?: UsersService;
  integrations?: IntegrationsService;
  orders?: OrdersService;
  shipments?: ShipmentsService;
  webhooks?: WebhooksService;
  products?: ProductsService;
  inventory?: InventoryService;
  importRuns?: ImportRunsService;
  marketplaceOffers?: MarketplaceOffersService;
}

export function createAppServices(
  db: DbClient | undefined,
  env: Env,
  overrides: AppServices = {},
  options: { temporalInspector?: TemporalWorkflowInspector } = {},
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

  const storage: ObjectStorage =
    env.S3_ENDPOINT && env.S3_ACCESS_KEY && env.S3_SECRET_KEY
      ? new S3ObjectStorage({
          endpoint: env.S3_ENDPOINT,
          region: env.S3_REGION,
          bucket: env.S3_BUCKET,
          accessKeyId: env.S3_ACCESS_KEY,
          secretAccessKey: env.S3_SECRET_KEY,
        })
      : new InMemoryObjectStorage();

  if (!db) {
    return { ...overrides };
  }

  if (!defaultRegistry.getCourier("ALLEGRO_WZA")) {
    defaultRegistry.registerCourier(new AllegroWzaCourierAdapter());
  }

  return {
    setup:
      overrides.setup ??
      createDrizzleSetupService(db, {
        sessionIdleTtlMs: env.SESSION_IDLE_TTL_MS,
        sessionAbsoluteTtlMs: env.SESSION_ABSOLUTE_TTL_MS,
      }),
    auth:
      overrides.auth ??
      createDrizzleAuthService(db, {
        sessionIdleTtlMs: env.SESSION_IDLE_TTL_MS,
        sessionAbsoluteTtlMs: env.SESSION_ABSOLUTE_TTL_MS,
      }),
    users: overrides.users ?? createDrizzleUsersService(db),
    integrations:
      overrides.integrations ??
      createDrizzleIntegrationsService(db, getVault, {
        allegroClientId: env.ALLEGRO_CLIENT_ID,
        allegroClientSecret: env.ALLEGRO_CLIENT_SECRET,
        allegroRedirectUri: env.ALLEGRO_REDIRECT_URI,
        stateSecret: env.OPENBASE_SECRET_KEY,
        temporalInspector: options.temporalInspector,
      }),
    orders: overrides.orders ?? createDrizzleOrdersService(db),
    shipments:
      overrides.shipments ??
      createDrizzleShipmentsService(db, getVault, storage),
    webhooks: overrides.webhooks ?? createDrizzleWebhooksService(db, getVault),
    products: overrides.products ?? createDrizzleProductsService(db),
    inventory: overrides.inventory ?? createDrizzleInventoryService(db),
    importRuns: overrides.importRuns ?? createDrizzleImportRunsService(db),
    marketplaceOffers:
      overrides.marketplaceOffers ?? createDrizzleMarketplaceOffersService(db),
  };
}

export type {
  SetupService,
  AuthService,
  UsersService,
  IntegrationsService,
  OrdersService,
  ShipmentsService,
  WebhooksService,
  ProductsService,
  InventoryService,
  ImportRunsService,
  MarketplaceOffersService,
};
