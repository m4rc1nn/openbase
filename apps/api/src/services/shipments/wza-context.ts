import { and, eq } from "drizzle-orm";
import { integrations, type DbClient } from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import type { IntegrationRegistry } from "@openbase/integrations-core";
import { resolveEffectiveParentIntegrationId } from "@openbase/integrations-core";
import {
  AddressSchema,
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  resolveIntegrationBaseUrl,
  type Address,
} from "@openbase/contracts";
import { Value } from "@sinclair/typebox/value";
import { AllegroWzaCourierAdapter } from "@openbase/integration-allegro";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";

export interface ResolvedWzaContext {
  readonly wzaIntegration?: typeof integrations.$inferSelect;
  readonly linkedMarketplace: typeof integrations.$inferSelect;
  readonly decryptedCredentials: Record<string, unknown>;
  readonly wzaAdapter: AllegroWzaCourierAdapter;
  readonly ownsAdapter: boolean;
  readonly defaultPickupAddress?: Address;
  readonly senderAddress?: Address;
}

export function resolveWzaAdapter(registry: IntegrationRegistry): {
  readonly adapter: AllegroWzaCourierAdapter;
  readonly ownsAdapter: boolean;
} {
  const registered = registry.getCourier(CoreIntegrationProvider.ALLEGRO_WZA);
  if (registered instanceof AllegroWzaCourierAdapter) {
    return { adapter: registered, ownsAdapter: false };
  }
  return { adapter: new AllegroWzaCourierAdapter(), ownsAdapter: true };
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
          eq(integrations.provider, CoreIntegrationProvider.ALLEGRO),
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

    const isWza =
      mode === "wza" ||
      integrationRow.provider.toUpperCase() ===
        CoreIntegrationProvider.ALLEGRO_WZA;

    if (isWza) {
      if (
        !allowInactiveCourier &&
        integrationRow.status !== IntegrationStatus.ACTIVE
      ) {
        throw new UnprocessableEntityError(
          `ALLEGRO_WZA integration '${integrationRow.id}' is not active.`,
        );
      }
      wzaIntegration = integrationRow;
      const linkedId =
        resolveEffectiveParentIntegrationId(integrationRow) ?? "";

      if (!linkedId) {
        throw new UnprocessableEntityError(
          "ALLEGRO_WZA integration is missing parentIntegrationId.",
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
            eq(integrations.provider, CoreIntegrationProvider.ALLEGRO),
            eq(integrations.status, IntegrationStatus.ACTIVE),
          ),
        )
        .limit(1);

      if (!foundMarketplace) {
        throw new UnprocessableEntityError(
          `Linked active ALLEGRO marketplace integration '${linkedId}' was not found.`,
        );
      }
      linkedMarketplace = foundMarketplace;
    } else {
      if (
        integrationRow.type !== IntegrationType.MARKETPLACE ||
        integrationRow.provider.toUpperCase() !==
          CoreIntegrationProvider.ALLEGRO ||
        integrationRow.status !== IntegrationStatus.ACTIVE
      ) {
        throw new UnprocessableEntityError(
          `Linked active ALLEGRO marketplace integration '${integrationId}' was not found.`,
        );
      }
      linkedMarketplace = integrationRow;
    }
  }

  if (!linkedMarketplace) {
    throw new NotFoundError(
      "Linked active ALLEGRO marketplace integration was not found.",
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

  const decryptedCredentials = getVault().decrypt(
    linkedMarketplace.encryptedCredentials,
  );
  const resolvedBaseUrl = resolveIntegrationBaseUrl(
    linkedMarketplace.provider,
    decryptedCredentials,
    linkedMarketplace.config,
  );
  if (resolvedBaseUrl) {
    decryptedCredentials["baseUrl"] = resolvedBaseUrl;
  }

  let defaultPickupAddress: Address | undefined;
  let senderAddress: Address | undefined;
  if (wzaIntegration) {
    if (
      Value.Check(AddressSchema, wzaIntegration.config["defaultPickupAddress"])
    ) {
      defaultPickupAddress = wzaIntegration.config["defaultPickupAddress"];
    }
    if (Value.Check(AddressSchema, wzaIntegration.config["senderAddress"])) {
      senderAddress = wzaIntegration.config["senderAddress"];
    }
  }

  const { adapter: wzaAdapter, ownsAdapter } = resolveWzaAdapter(registry);
  return {
    wzaIntegration,
    linkedMarketplace,
    decryptedCredentials,
    wzaAdapter,
    ownsAdapter,
    defaultPickupAddress,
    senderAddress,
  };
}
