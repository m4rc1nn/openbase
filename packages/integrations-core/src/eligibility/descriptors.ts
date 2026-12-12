import {
  CoreIntegrationProvider,
  CourierBindingMode,
  IntegrationType,
  readLinkedMarketplaceIntegrationId,
  type CourierProviderDescriptor,
} from "@openbase/contracts";

/**
 * Declarative courier binding capabilities keyed by normalized provider ID.
 */
export const COURIER_PROVIDER_DESCRIPTORS: Readonly<
  Record<string, CourierProviderDescriptor>
> = {
  [CoreIntegrationProvider.ALLEGRO_WZA]: {
    provider: CoreIntegrationProvider.ALLEGRO_WZA,
    bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    requiredParentProvider: CoreIntegrationProvider.ALLEGRO,
    inheritsParentCredentials: true,
    maxActivePerParent: 1,
  },
  [CoreIntegrationProvider.INPOST]: {
    provider: CoreIntegrationProvider.INPOST,
    bindingMode: CourierBindingMode.INDEPENDENT,
    inheritsParentCredentials: false,
    maxActivePerParent: null,
  },
};

/**
 * Resolves the binding capability descriptor for any courier provider.
 * Unknown or custom couriers default to INDEPENDENT.
 */
export function getCourierProviderDescriptor(
  provider: string,
): CourierProviderDescriptor {
  const normalized = provider.trim().toUpperCase();
  const known = COURIER_PROVIDER_DESCRIPTORS[normalized];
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
  return Object.values(COURIER_PROVIDER_DESCRIPTORS).filter(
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
