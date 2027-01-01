import {
  CoreIntegrationProvider,
  CourierBindingMode,
  IntegrationType,
  readLinkedMarketplaceIntegrationId,
  type CourierProviderDescriptor,
} from "@openbase/contracts";

const ERLI_BROKERED_DELIVERY_METHOD_RE = /^(?:erli|internal)[A-Z]/;

function isErliBrokeredMethodId(
  deliveryMethodId: string | null | undefined,
): boolean {
  if (typeof deliveryMethodId !== "string") {
    return false;
  }
  const trimmed = deliveryMethodId.trim();
  return trimmed.length > 0 && ERLI_BROKERED_DELIVERY_METHOD_RE.test(trimmed);
}

const DESCRIPTOR_MAP = new Map<string, CourierProviderDescriptor>([
  [
    CoreIntegrationProvider.ALLEGRO_WZA,
    {
      provider: CoreIntegrationProvider.ALLEGRO_WZA,
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
      requiredParentProvider: CoreIntegrationProvider.ALLEGRO,
      inheritsParentCredentials: true,
      maxActivePerParent: 1,
      supportsDeliveryProposals: true,
      supportsProtocolPdf: true,
      supportsPickupScheduling: true,
    },
  ],
  [
    CoreIntegrationProvider.ERLI_SHIPPING,
    {
      provider: CoreIntegrationProvider.ERLI_SHIPPING,
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
      requiredParentProvider: CoreIntegrationProvider.ERLI,
      inheritsParentCredentials: true,
      maxActivePerParent: 1,
      supportsDeliveryProposals: false,
      supportsProtocolPdf: true,
      supportsPickupScheduling: false,
      isDeliveryMethodSupported: isErliBrokeredMethodId,
    },
  ],
  [
    CoreIntegrationProvider.INPOST,
    {
      provider: CoreIntegrationProvider.INPOST,
      bindingMode: CourierBindingMode.INDEPENDENT,
      inheritsParentCredentials: false,
      maxActivePerParent: null,
      supportedCodCurrencies: ["PLN"],
    },
  ],
]);

/**
 * Returns a live snapshot of all registered courier capability descriptors.
 */
export function getCourierProviderDescriptors(): Readonly<
  Record<string, CourierProviderDescriptor>
> {
  return Object.fromEntries(DESCRIPTOR_MAP.entries());
}

/**
 * Declarative courier binding capabilities keyed by normalized provider ID.
 * Updated dynamically when `registerCourierProviderDescriptor` is called.
 */
const DESCRIPTOR_RECORD: Record<string, CourierProviderDescriptor> =
  Object.fromEntries(DESCRIPTOR_MAP.entries());

export const COURIER_PROVIDER_DESCRIPTORS: Readonly<
  Record<string, CourierProviderDescriptor>
> = DESCRIPTOR_RECORD;

/**
 * Registers or overrides a courier provider's declarative capability descriptor
 * so new courier connectors do not require editing core eligibility tables.
 */
export function registerCourierProviderDescriptor(
  descriptor: CourierProviderDescriptor,
): void {
  const normalized = descriptor.provider.trim().toUpperCase();
  const existing = DESCRIPTOR_MAP.get(normalized);
  const entry: CourierProviderDescriptor = {
    ...descriptor,
    provider: normalized,
    isDeliveryMethodSupported:
      descriptor.isDeliveryMethodSupported ??
      existing?.isDeliveryMethodSupported,
  };
  DESCRIPTOR_MAP.set(normalized, entry);
  DESCRIPTOR_RECORD[normalized] = entry;
}

/**
 * Resolves the binding capability descriptor for any courier provider.
 * Unknown or custom couriers default to INDEPENDENT.
 */
export function getCourierProviderDescriptor(
  provider: string,
): CourierProviderDescriptor {
  const normalized = provider.trim().toUpperCase();
  const known = DESCRIPTOR_MAP.get(normalized);
  if (known) {
    return known;
  }
  return {
    provider: normalized,
    bindingMode: CourierBindingMode.INDEPENDENT,
    inheritsParentCredentials: false,
    maxActivePerParent: null,
  };
}

/**
 * Returns true if the courier provider is bound to a parent marketplace integration.
 */
export function isMarketplaceBoundCourierProvider(provider: string): boolean {
  return (
    getCourierProviderDescriptor(provider).bindingMode ===
    CourierBindingMode.MARKETPLACE_BOUND
  );
}

/**
 * Returns the CourierBindingMode for COURIER integrations, or null for non-courier types.
 */
export function getCourierBindingMode(
  type: IntegrationType | string,
  provider: string,
): CourierBindingMode | null {
  if (type.trim().toUpperCase() !== IntegrationType.COURIER) {
    return null;
  }
  return getCourierProviderDescriptor(provider).bindingMode;
}

/**
 * Lists courier provider descriptors that bind to the given marketplace provider.
 */
export function getBoundCourierDescriptorsForMarketplace(
  marketplaceProvider: string,
): readonly CourierProviderDescriptor[] {
  const normalized = marketplaceProvider.trim().toUpperCase();
  return Array.from(DESCRIPTOR_MAP.values()).filter(
    (descriptor) =>
      descriptor.bindingMode === CourierBindingMode.MARKETPLACE_BOUND &&
      descriptor.requiredParentProvider?.toUpperCase() === normalized,
  );
}

/**
 * Resolves the parent integration ID using parentIntegrationId as the single source of truth,
 * with a compatibility fallback to config.linkedMarketplaceIntegrationId during migration.
 */
export function resolveEffectiveParentIntegrationId(integration: {
  readonly parentIntegrationId?: string | null;
  readonly config?: Readonly<Record<string, unknown>> | null;
}): string | null {
  if (typeof integration.parentIntegrationId === "string") {
    const trimmed = integration.parentIntegrationId.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return readLinkedMarketplaceIntegrationId(integration.config);
}
