import { parseFeatureFlagsFromEnv } from "@openbase/contracts";
import { defaultRegistry } from "@openbase/integrations-core";
import { registerAllegroPlugins } from "@openbase/integration-allegro";
import { registerErliPlugins } from "@openbase/integration-erli";
import { registerInPostPlugins } from "@openbase/integration-inpost";
import type { DbClient } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import type { Env } from "../config/env";
import type { TemporalWorkflowInspector } from "../lib/temporal-status";
import {
  createDrizzleAnalyticsService,
  type AnalyticsService,
} from "./analytics.service";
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
  createDrizzleBundlesService,
  type BundlesService,
} from "./bundles/bundles.service";
import {
  createDrizzleInventoryService,
  type InventoryService,
} from "./inventory.service";
import {
  createDrizzleDeliveriesService,
  type DeliveriesService,
} from "./deliveries/deliveries.service";
import {
  createDrizzleImportRunsService,
  type ImportRunsService,
} from "./import-runs.service";
import {
  createDrizzleMarketplaceOffersService,
  type MarketplaceOffersService,
} from "./marketplace-offers.service";
import {
  createDrizzleBulkEditSelectionsService,
  type BulkEditSelectionsService,
} from "./bulk-edit/selections.service";
import { createDrizzleSetupService, type SetupService } from "./setup.service";
import { createDrizzleAuthService, type AuthService } from "./auth.service";
import { createDrizzleUsersService, type UsersService } from "./users.service";

export interface AppServices {
  analytics?: AnalyticsService;
  setup?: SetupService;
  auth?: AuthService;
  users?: UsersService;
  integrations?: IntegrationsService;
  orders?: OrdersService;
  shipments?: ShipmentsService;
  webhooks?: WebhooksService;
  products?: ProductsService;
  bundles?: BundlesService;
  inventory?: InventoryService;
  deliveries?: DeliveriesService;
  importRuns?: ImportRunsService;
  marketplaceOffers?: MarketplaceOffersService;
  bulkEditSelections?: BulkEditSelectionsService;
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

  if (!db) {
    return { ...overrides };
  }

  if (!defaultRegistry.getPlugin("ALLEGRO")) {
    registerAllegroPlugins(defaultRegistry);
  }
  if (!defaultRegistry.getPlugin("ERLI")) {
    registerErliPlugins(defaultRegistry);
  }
  if (!defaultRegistry.getPlugin("INPOST")) {
    registerInPostPlugins(defaultRegistry);
  }

  const oauthEnv: Readonly<Record<string, string | undefined>> = {
    NODE_ENV: env.NODE_ENV,
    OPENBASE_PUBLIC_URL: env.OPENBASE_PUBLIC_URL,
    ALLEGRO_CLIENT_ID: env.ALLEGRO_CLIENT_ID,
    ALLEGRO_CLIENT_SECRET: env.ALLEGRO_CLIENT_SECRET,
    ALLEGRO_REDIRECT_URI: env.ALLEGRO_REDIRECT_URI,
  };

  return {
    analytics: overrides.analytics ?? createDrizzleAnalyticsService(db),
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
        registry: defaultRegistry,
        env: oauthEnv,
        stateSecret: env.OPENBASE_SECRET_KEY,
        temporalInspector: options.temporalInspector,
      }),
    orders: overrides.orders ?? createDrizzleOrdersService(db),
    shipments:
      overrides.shipments ??
      createDrizzleShipmentsService(db, getVault, defaultRegistry, {
        temporalInspector: options.temporalInspector,
        env: oauthEnv,
      }),
    webhooks:
      overrides.webhooks ??
      createDrizzleWebhooksService(db, getVault, defaultRegistry),
    products:
      overrides.products ??
      createDrizzleProductsService(db, {
        getFeatureFlags: () =>
          parseFeatureFlagsFromEnv({
            FEATURE_OFFER_MAX_STOCK: env.FEATURE_OFFER_MAX_STOCK,
            FEATURE_PURCHASE_COST: env.FEATURE_PURCHASE_COST,
          }),
      }),
    inventory: overrides.inventory ?? createDrizzleInventoryService(db),
    deliveries: overrides.deliveries ?? createDrizzleDeliveriesService(db),
    bundles: overrides.bundles ?? createDrizzleBundlesService(db),
    importRuns: overrides.importRuns ?? createDrizzleImportRunsService(db),
    marketplaceOffers:
      overrides.marketplaceOffers ??
      createDrizzleMarketplaceOffersService(db, {
        getFeatureFlags: () =>
          parseFeatureFlagsFromEnv({
            FEATURE_OFFER_MAX_STOCK: env.FEATURE_OFFER_MAX_STOCK,
            FEATURE_PURCHASE_COST: env.FEATURE_PURCHASE_COST,
          }),
      }),
    bulkEditSelections:
      overrides.bulkEditSelections ??
      createDrizzleBulkEditSelectionsService(db),
  };
}

export type {
  AnalyticsService,
  SetupService,
  AuthService,
  UsersService,
  IntegrationsService,
  OrdersService,
  ShipmentsService,
  WebhooksService,
  ProductsService,
  BundlesService,
  InventoryService,
  DeliveriesService,
  ImportRunsService,
  MarketplaceOffersService,
  BulkEditSelectionsService,
};
