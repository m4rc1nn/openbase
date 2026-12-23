import { stockOperations } from "./stock-operations";
import { createSalesDashboard } from "./sales-dashboard";
import { parseFeatureFlagsFromEnv } from "@openbase/contracts";
import { defaultRegistry } from "@openbase/integrations-core";
import {
  AllegroMarketplaceAdapter,
  AllegroWzaCourierAdapter,
} from "@openbase/integration-allegro";
import { InPostCourierAdapter } from "@openbase/integration-inpost";
import type { DbClient } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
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
import {
  createDrizzleDeliveryOrdersService,
  type DeliveryOrdersService,
} from "./delivery-orders.service";

export interface AppServices {
  setup?: SetupService;
  auth?: AuthService;
  users?: UsersService;
  integrations?: IntegrationsService;
  orders?: OrdersService;
  salesDashboard?: ReturnType<typeof createSalesDashboard>;
  shipments?: ShipmentsService;
  webhooks?: WebhooksService;
  products?: ProductsService;
  bundles?: BundlesService;
  stockOperations?: ReturnType<typeof stockOperations>;
  inventory?: InventoryService;
  deliveries?: DeliveriesService;
  deliveryOrders?: DeliveryOrdersService;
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

  if (!defaultRegistry.getCourier("ALLEGRO_WZA")) {
    defaultRegistry.registerCourier(new AllegroWzaCourierAdapter());
  }
  if (!defaultRegistry.getCourier("INPOST")) {
    defaultRegistry.registerCourier(new InPostCourierAdapter());
  }
  if (!defaultRegistry.getMarketplace("ALLEGRO")) {
    defaultRegistry.registerMarketplace(new AllegroMarketplaceAdapter());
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
    salesDashboard: overrides.salesDashboard ?? createSalesDashboard(db),
    shipments:
      overrides.shipments ??
      createDrizzleShipmentsService(db, getVault, defaultRegistry, {
        temporalInspector: options.temporalInspector,
        allegroClientId: env.ALLEGRO_CLIENT_ID,
        allegroClientSecret: env.ALLEGRO_CLIENT_SECRET,
      }),
    webhooks: overrides.webhooks ?? createDrizzleWebhooksService(db, getVault),
    products:
      overrides.products ??
      createDrizzleProductsService(db, {
        getFeatureFlags: () =>
          parseFeatureFlagsFromEnv({
            FEATURE_OFFER_MAX_STOCK: env.FEATURE_OFFER_MAX_STOCK,
            FEATURE_PURCHASE_COST: env.FEATURE_PURCHASE_COST,
          }),
      }),
    stockOperations: overrides.stockOperations ?? stockOperations(db),
    inventory: overrides.inventory ?? createDrizzleInventoryService(db),
    deliveries: overrides.deliveries ?? createDrizzleDeliveriesService(db),
    deliveryOrders:
      overrides.deliveryOrders ?? createDrizzleDeliveryOrdersService(db),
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
  DeliveryOrdersService,
  ImportRunsService,
  MarketplaceOffersService,
  BulkEditSelectionsService,
};
