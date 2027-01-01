import type {
  Address,
  CourierMoneyAmount,
  CreateOrderRequest,
  DeliveryOption,
  IntegrationConfig,
  LabelFormat,
  PickupTime,
} from "@openbase/contracts";

export interface OAuthTokenExchangeResult {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
}

export interface OAuth2ProviderCapability {
  isConfigured(env: Readonly<Record<string, string | undefined>>): boolean;
  getDefaultRedirectUri(
    env: Readonly<Record<string, string | undefined>>,
  ): string | null;
  resolveClientCredentials(input: {
    readonly clientId?: string;
    readonly clientSecret?: string;
    readonly storedClientId?: string;
    readonly storedClientSecret?: string;
    readonly env: Readonly<Record<string, string | undefined>>;
  }): { readonly clientId: string; readonly clientSecret: string } | null;
  buildAuthorizeUrl(params: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly state: string;
    readonly sandbox: boolean;
  }): string;
  exchangeAuthorizationCode(params: {
    readonly code: string;
    readonly redirectUri: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly sandbox: boolean;
    readonly fetcher?: typeof fetch;
  }): Promise<OAuthTokenExchangeResult>;
  refreshAccessToken(params: {
    readonly refreshToken: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly sandbox: boolean;
    readonly fetcher?: typeof fetch;
  }): Promise<OAuthTokenExchangeResult>;
  isTokenExpiringSoon(
    credentials: Readonly<Record<string, unknown>>,
    bufferMs?: number,
  ): boolean;
  isInvalidGrantError(err: unknown): boolean;
}

export type WebhookAction =
  | { readonly kind: "SYNC_ORDER"; readonly externalOrderId?: string }
  | { readonly kind: "SYNC_OFFER"; readonly externalOfferId?: string }
  | {
      readonly kind: "UPDATE_TRACKING";
      readonly trackingNumber?: string;
      readonly shipmentId?: string;
    }
  | { readonly kind: "IGNORE"; readonly reason: string };

export interface WebhookProviderCapability {
  readonly signatureHeaders: readonly string[];
  verifySignature(options: {
    readonly rawBody: Buffer | string;
    readonly headers: Record<string, string | string[] | undefined>;
    readonly secret: string;
  }): boolean;
  extractEventMetadata(
    payload: Record<string, unknown>,
    rawBody: Buffer | string,
  ): { readonly externalEventId: string; readonly eventType: string };
  classifyWebhookEvent(event: {
    readonly eventType: string;
    readonly payload: Record<string, unknown>;
  }): WebhookAction;
}

export interface ExternalOrderShipment {
  readonly shipmentId: string;
  readonly waybill: string;
  readonly carrierId: string;
  readonly nativeShipmentId?: string | null;
  readonly createdAt?: string;
}

export interface MarketplaceOrderEventsCapability {
  buildOfferExternalUrl?(
    config: IntegrationConfig,
    externalOfferId: string,
  ): string | null;
  fetchOrderById?(
    credentials: Record<string, unknown>,
    externalOrderId: string,
  ): Promise<CreateOrderRequest>;
  fetchChangedOrderIds?(
    credentials: Record<string, unknown>,
    sinceCursor?: string,
  ): Promise<{
    readonly orderIds: readonly string[];
    readonly nextCursor?: string;
    readonly fallbackToFullSync?: boolean;
  }>;
  getExistingOrderShipments?(
    credentials: Record<string, unknown>,
    externalOrderId: string,
  ): Promise<readonly ExternalOrderShipment[]>;
}

export interface CourierDeliveryProposalsResult {
  readonly supportsMultiPackage: boolean;
  readonly suggestedInput: {
    readonly deliveryMethodId: string | null;
    readonly credentialsId: string | null;
    readonly cashOnDelivery: CourierMoneyAmount | null;
    readonly insurance: CourierMoneyAmount | null;
    readonly additionalServices: string[];
    readonly additionalProperties: Record<string, string>;
  };
  readonly deliveryOptions: DeliveryOption[];
}

export interface CourierShipmentCommandStatus {
  readonly commandId: string;
  readonly status: "IN_PROGRESS" | "SUCCESS" | "ERROR" | null;
  readonly shipmentId: string | null;
  readonly errors?: readonly {
    readonly message?: string | null;
    readonly details?: string | null;
  }[];
}

export interface CourierShipmentPackageWaybill {
  readonly carrierId: string | null;
  readonly carrierWaybill: string | null;
}

export interface CourierBoundShipmentPackageInput {
  readonly weightKg: number;
  readonly dimensions?: {
    readonly lengthCm: number;
    readonly widthCm: number;
    readonly heightCm: number;
  };
}

export interface CourierCreateBoundShipmentsInput {
  readonly externalOrderId: string;
  readonly deliveryMethodId: string;
  readonly packages: readonly CourierBoundShipmentPackageInput[];
  readonly reference?: string;
  readonly config?: IntegrationConfig;
}

export interface CourierCreatedBoundShipment {
  readonly shipmentId: string;
  readonly trackingNumber: string;
  readonly carrier: string;
  readonly labelFormat: LabelFormat;
  readonly packages: readonly {
    readonly packageIndex: number;
    readonly shipmentId: string;
    readonly waybill: string | null;
  }[];
}

export interface CourierParcelTrackingItem {
  readonly shipmentId: string;
  readonly trackingNumber: string | null;
  readonly status: string;
  readonly statusDescription?: string;
  readonly timestamp: string;
  readonly isDelivered: boolean;
  readonly isReturned: boolean;
  readonly isCancelled: boolean;
}

export interface CourierProposalAndPickupCapability {
  isNativeShipmentId?(externalShipmentId: string): boolean;
  downloadBatchLabels?(
    credentials: Record<string, unknown>,
    shipmentIds: readonly string[],
    format?: LabelFormat,
  ): Promise<{ readonly buffer: Buffer; readonly format: LabelFormat }>;
  downloadLabelBuffers?(
    credentials: Record<string, unknown>,
    shipmentIds: readonly string[],
    format?: LabelFormat,
  ): Promise<readonly Buffer[]>;
  getDeliveryProposals?(
    credentials: Record<string, unknown>,
    input: {
      readonly externalOrderId: string;
      readonly config?: IntegrationConfig;
    },
  ): Promise<CourierDeliveryProposalsResult>;
  createBoundShipments?(
    credentials: Record<string, unknown>,
    input: CourierCreateBoundShipmentsInput,
  ): Promise<CourierCreatedBoundShipment>;
  getBatchParcelTracking?(
    credentials: Record<string, unknown>,
    parcelIds: readonly string[],
  ): Promise<readonly CourierParcelTrackingItem[]>;
  getShipmentCommandStatus?(
    credentials: Record<string, unknown>,
    commandId: string,
  ): Promise<CourierShipmentCommandStatus>;
  getShipmentPackageWaybills?(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<readonly CourierShipmentPackageWaybill[]>;
  downloadProtocolPdf?(
    credentials: Record<string, unknown>,
    shipmentIds: readonly string[],
  ): Promise<Buffer>;
  getPickupProposals?(
    credentials: Record<string, unknown>,
    input: {
      readonly shipmentIds: readonly string[];
      readonly address: Address;
      readonly readyDate?: string;
    },
  ): Promise<{
    readonly pickupTimes: PickupTime[];
    readonly carrierId?: string;
  }>;
  createPickup?(
    credentials: Record<string, unknown>,
    input: {
      readonly shipmentIds: readonly string[];
      readonly address: Address;
      readonly pickupTime: PickupTime;
      readonly commandId?: string;
    },
  ): Promise<{
    readonly commandId: string;
    readonly pickupId: string | null;
    readonly status: "IN_PROGRESS" | "SUCCESS" | "ERROR";
  }>;
}
