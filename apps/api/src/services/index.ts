import type { DbClient } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import {
  InMemoryObjectStorage,
  S3ObjectStorage,
  type ObjectStorage,
} from "@openbase/storage";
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
import {
  createDrizzleWarehousesService,
  type WarehousesService,
} from "./warehouses.service";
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

export interface AppServices {
  apiKeys?: ApiKeysService;
  integrations?: IntegrationsService;
  orders?: OrdersService;
  shipments?: ShipmentsService;
  webhooks?: WebhooksService;
  warehouses?: WarehousesService;
  products?: ProductsService;
  inventory?: InventoryService;
  importRuns?: ImportRunsService;
  marketplaceOffers?: MarketplaceOffersService;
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

  return {
    apiKeys: overrides.apiKeys ?? createDrizzleApiKeysService(db),
    integrations:
      overrides.integrations ?? createDrizzleIntegrationsService(db, getVault),
    orders: overrides.orders ?? createDrizzleOrdersService(db),
    shipments:
      overrides.shipments ??
      createDrizzleShipmentsService(db, getVault, storage),
    webhooks: overrides.webhooks ?? createDrizzleWebhooksService(db, getVault),
    warehouses: overrides.warehouses ?? createDrizzleWarehousesService(db),
    products: overrides.products ?? createDrizzleProductsService(db),
    inventory: overrides.inventory ?? createDrizzleInventoryService(db),
    importRuns: overrides.importRuns ?? createDrizzleImportRunsService(db),
    marketplaceOffers:
      overrides.marketplaceOffers ?? createDrizzleMarketplaceOffersService(db),
  };
}

export type {
  ApiKeysService,
  IntegrationsService,
  OrdersService,
  ShipmentsService,
  WebhooksService,
  WarehousesService,
  ProductsService,
  InventoryService,
  ImportRunsService,
  MarketplaceOffersService,
};
