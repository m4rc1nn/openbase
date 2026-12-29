import type {
  CredentialValidationResult,
  IntegrationConfig,
  ProviderManifest,
} from "@openbase/contracts";
import type { CourierAdapter } from "../adapters/courier";
import type { InvoiceAdapter } from "../adapters/invoice";
import type { MarketplaceAdapter } from "../adapters/marketplace";
import type {
  CourierProposalAndPickupCapability,
  MarketplaceOrderEventsCapability,
  OAuth2ProviderCapability,
  WebhookProviderCapability,
} from "./capabilities";

export interface IntegrationPlugin {
  readonly manifest: ProviderManifest;
  validateCredentials(
    credentials: unknown,
  ): CredentialValidationResult<Record<string, unknown>, string>;
  validateConfig?(
    config: unknown,
  ): CredentialValidationResult<IntegrationConfig, string>;
  resolveBaseUrl?(
    credentials: Readonly<Record<string, unknown>>,
    config?: IntegrationConfig | null,
  ): string | undefined;
  enrichRuntimeCredentials?(
    credentials: Readonly<Record<string, unknown>>,
    config?: IntegrationConfig | null,
  ): Record<string, unknown>;
  readonly marketplaceAdapter?: MarketplaceAdapter;
  readonly courierAdapter?: CourierAdapter;
  readonly invoiceAdapter?: InvoiceAdapter;
  readonly oauth?: OAuth2ProviderCapability;
  readonly webhooks?: WebhookProviderCapability;
  readonly marketplaceExtras?: MarketplaceOrderEventsCapability;
  readonly courierExtras?: CourierProposalAndPickupCapability;
  destroy?(): void;
}
