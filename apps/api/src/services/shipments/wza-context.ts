import { and, eq } from "drizzle-orm";
import { integrations, type DbClient } from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import {
  getBoundCourierDescriptorsForMarketplace,
  resolveEffectiveParentIntegrationId,
  type CourierAdapter,
  type CourierProposalAndPickupCapability,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import {
  AddressSchema,
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  isContractValue,
  type Address,
} from "@openbase/contracts";
import { resolveFreshIntegrationCredentials } from "./integration-credentials";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";

export interface ResolvedWzaContext {
  readonly wzaIntegration?: typeof integrations.$inferSelect;
  readonly linkedMarketplace: typeof integrations.$inferSelect;
  readonly decryptedCredentials: Record<string, unknown>;
  readonly courierAdapter: CourierAdapter;
  readonly courierExtras: CourierProposalAndPickupCapability;
  readonly defaultPickupAddress?: Address;
  readonly senderAddress?: Address;
}

export function resolveBoundCourierCapabilities(
  registry: IntegrationRegistry,
  provider: string = CoreIntegrationProvider.ALLEGRO_WZA,
): {
  readonly courierAdapter: CourierAdapter;
  readonly courierExtras: CourierProposalAndPickupCapability;
} {
  const plugin = registry.getPlugin(provider);
  const courierAdapter =
    plugin?.courierAdapter ?? registry.getCourier(provider);
  const courierExtras = plugin?.courierExtras;
  if (!courierAdapter || !courierExtras) {
    throw new UnprocessableEntityError(
      `Courier plugin '${provider}' is not registered with required capabilities.`,
    );
  }
  return { courierAdapter, courierExtras };
}

export async function resolveWzaContextByIntegrationId(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly accountId: string;
  readonly integrationId: string;
  readonly mode: "wza" | "marketplace" | "auto";
  readonly expectedOrderIntegrationId?: string;
  readonly allowInactiveCourier?: boolean;
  readonly preloadedIntegration?: typeof integrations.$inferSelect;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): Promise<ResolvedWzaContext> {
  const {
    db,
    getVault,
    registry,
    accountId,
    integrationId,
    mode,
    expectedOrderIntegrationId,
    allowInactiveCourier = false,
    preloadedIntegration,
    env,
  } = params;

  let wzaIntegration: typeof integrations.$inferSelect | undefined;
  let linkedMarketplace: typeof integrations.$inferSelect | undefined;

  if (mode === "marketplace") {
    const [found] = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.id, integrationId),
          eq(integrations.accountId, accountId),
          eq(integrations.type, IntegrationType.MARKETPLACE),
          eq(integrations.status, IntegrationStatus.ACTIVE),
        ),
      )
      .limit(1);
    linkedMarketplace = found;
  } else {
    let integrationRow = preloadedIntegration;
    if (!integrationRow) {
      const [found] = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.id, integrationId),
            eq(integrations.accountId, accountId),
          ),
        )
        .limit(1);
      integrationRow = found;
    }

    if (!integrationRow) {
      throw new NotFoundError(`Integration '${integrationId}' was not found.`);
    }

    const plugin = registry.getPlugin(integrationRow.provider);
    const isBoundCourier =
      mode === "wza" ||
      (integrationRow.type === IntegrationType.COURIER &&
        plugin?.manifest.inheritsParentCredentials === true);

    if (isBoundCourier) {
      if (
        !allowInactiveCourier &&
        integrationRow.status !== IntegrationStatus.ACTIVE
      ) {
        throw new UnprocessableEntityError(
          `Courier integration '${integrationRow.id}' is not active.`,
        );
      }
      wzaIntegration = integrationRow;
      const linkedId =
        resolveEffectiveParentIntegrationId(integrationRow) ?? "";

      if (!linkedId) {
        throw new UnprocessableEntityError(
          `Courier integration '${integrationRow.provider}' is missing parentIntegrationId.`,
        );
      }

      if (
        expectedOrderIntegrationId &&
        linkedId !== expectedOrderIntegrationId
      ) {
        throw new UnprocessableEntityError(
          "Selected shipping integration is linked to a different marketplace account than this order.",
        );
      }

      const [foundMarketplace] = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.id, linkedId),
            eq(integrations.accountId, accountId),
            eq(integrations.type, IntegrationType.MARKETPLACE),
            eq(integrations.status, IntegrationStatus.ACTIVE),
          ),
        )
        .limit(1);

      if (!foundMarketplace) {
        throw new UnprocessableEntityError(
          `Linked active marketplace integration '${linkedId}' was not found.`,
        );
      }
      linkedMarketplace = foundMarketplace;
    } else {
      if (
        integrationRow.type !== IntegrationType.MARKETPLACE ||
        integrationRow.status !== IntegrationStatus.ACTIVE
      ) {
        throw new UnprocessableEntityError(
          `Linked active marketplace integration '${integrationId}' was not found.`,
        );
      }
      linkedMarketplace = integrationRow;
    }
  }

  if (!linkedMarketplace) {
    throw new NotFoundError(
      "Linked active marketplace integration was not found.",
    );
  }

  if (
    expectedOrderIntegrationId &&
    linkedMarketplace.id !== expectedOrderIntegrationId
  ) {
    throw new UnprocessableEntityError(
      "Selected shipping integration is linked to a different marketplace account than this order.",
    );
  }

  const decryptedCredentials = await resolveFreshIntegrationCredentials({
    db,
    getVault,
    registry,
    integration: linkedMarketplace,
    env,
  });

  let defaultPickupAddress: Address | undefined;
  let senderAddress: Address | undefined;
  if (wzaIntegration) {
    if (
      isContractValue(
        AddressSchema,
        wzaIntegration.config["defaultPickupAddress"],
      )
    ) {
      defaultPickupAddress = wzaIntegration.config["defaultPickupAddress"];
    }
    if (
      isContractValue(AddressSchema, wzaIntegration.config["senderAddress"])
    ) {
      senderAddress = wzaIntegration.config["senderAddress"];
    }
  }

  const { courierAdapter, courierExtras } = resolveBoundCourierCapabilities(
    registry,
    wzaIntegration?.provider ??
      getBoundCourierDescriptorsForMarketplace(linkedMarketplace.provider)[0]
        ?.provider ??
      CoreIntegrationProvider.ALLEGRO_WZA,
  );
  return {
    wzaIntegration,
    linkedMarketplace,
    decryptedCredentials,
    courierAdapter,
    courierExtras,
    defaultPickupAddress,
    senderAddress,
  };
}
