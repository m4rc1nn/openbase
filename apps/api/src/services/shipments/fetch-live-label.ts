import { and, eq } from "drizzle-orm";
import { integrations, type DbClient } from "@openbase/database";
import {
  LabelFormat,
  parseShipmentMetadata,
  resolveIntegrationBaseUrl,
  type ShipmentMetadata,
} from "@openbase/contracts";
import {
  AllegroApiError,
  AllegroAuthorizationError,
} from "@openbase/integration-allegro";
import type { IntegrationRegistry } from "@openbase/integrations-core";
import type { CredentialVault } from "@openbase/security";
import { UnprocessableEntityError } from "../../lib/errors/domain-errors";
import type { AllegroOAuthClientConfig } from "./allegro-credentials";
import { lookupWzaShipmentIds, pollPendingWzaCommands } from "./wza-commands";
import { resolveWzaContextByIntegrationId } from "./wza-context";

export interface LiveLabelShipmentRow {
  readonly id: string;
  readonly orderId: string;
  readonly integrationId: string;
  readonly externalShipmentId: string;
  readonly carrier: string;
  readonly labelFormat: "PDF" | "ZPL" | "EPL" | null;
  readonly metadata: ShipmentMetadata;
}

const LABEL_FORMAT_MAP: Readonly<
  Record<"PDF" | "ZPL" | "EPL", LabelFormat>
> = {
  PDF: LabelFormat.PDF,
  ZPL: LabelFormat.ZPL,
  EPL: LabelFormat.EPL,
};

function toLabelFormat(format: "PDF" | "ZPL" | "EPL" | null): LabelFormat {
  return format ? LABEL_FORMAT_MAP[format] : LabelFormat.PDF;
}

export async function fetchLiveShipmentLabel(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly accountId: string;
  readonly shipmentRow: LiveLabelShipmentRow;
  readonly allegroOAuth?: AllegroOAuthClientConfig;
}): Promise<{ readonly buffer: Buffer; readonly format: LabelFormat }> {
  const { db, getVault, registry, accountId, shipmentRow, allegroOAuth } =
    params;
  const source = parseShipmentMetadata(shipmentRow.metadata).source;

  let buffer: Buffer;
  let format: LabelFormat;

  if (source === "ALLEGRO_WZA" || source === "ALLEGRO_EXISTING") {
    const lookup = await lookupWzaShipmentIds({
      db,
      accountId,
      orderId: shipmentRow.orderId,
      externalShipmentId: shipmentRow.externalShipmentId,
      metadata: shipmentRow.metadata,
    });
    const { decryptedCredentials, wzaAdapter, ownsAdapter } =
      await resolveWzaContextByIntegrationId({
        db,
        getVault,
        registry,
        accountId,
        integrationId: shipmentRow.integrationId,
        mode: source === "ALLEGRO_WZA" ? "wza" : "marketplace",
        allowInactiveCourier: true,
        allegroOAuth,
      });

    try {
      const wzaIds =
        lookup.ids.length > 0
          ? lookup.ids
          : await pollPendingWzaCommands({
              db,
              wzaAdapter,
              credentials: decryptedCredentials,
              accountId,
              shipmentRow,
              pending: lookup.pending,
            });
      buffer = await wzaAdapter.downloadWzaLabelA6Pdf(
        decryptedCredentials,
        wzaIds,
      );
      format = LabelFormat.PDF;
    } catch (err: unknown) {
      if (err instanceof UnprocessableEntityError) throw err;
      if (err instanceof AllegroAuthorizationError) {
        throw new UnprocessableEntityError(
          "Linked Allegro integration lacks permission to download shipping labels. Re-authorize Allegro in Integrations.",
        );
      }
      if (
        err instanceof AllegroApiError &&
        (err.status === 404 || err.status === 410)
      ) {
        throw new UnprocessableEntityError(
          "Could not retrieve the shipping label from Allegro. The label may have expired or been cancelled.",
        );
      }
      throw err;
    } finally {
      if (ownsAdapter) wzaAdapter.destroy();
    }
  } else {
    const [integrationRow] = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.id, shipmentRow.integrationId),
          eq(integrations.accountId, accountId),
        ),
      )
      .limit(1);
    if (!integrationRow) {
      throw new UnprocessableEntityError(
        "The courier integration for this shipment is no longer available.",
      );
    }
    const adapter = registry.getCourier(integrationRow.provider.toUpperCase());
    if (!adapter || typeof adapter.downloadLabel !== "function") {
      throw new UnprocessableEntityError(
        `Automatic label retrieval is not supported for carrier '${shipmentRow.carrier}'.`,
      );
    }
    const decrypted = getVault().decrypt(integrationRow.encryptedCredentials);
    const resolvedBaseUrl = resolveIntegrationBaseUrl(
      integrationRow.provider,
      decrypted,
      integrationRow.config,
    );
    if (resolvedBaseUrl) decrypted.baseUrl = resolvedBaseUrl;

    try {
      const result = await adapter.downloadLabel(
        decrypted,
        shipmentRow.externalShipmentId,
        toLabelFormat(shipmentRow.labelFormat),
      );
      buffer = result.buffer;
      format = result.format;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      if (/\b(404|410)\b/.test(msg)) {
        throw new UnprocessableEntityError(
          `Could not retrieve the shipping label from ${shipmentRow.carrier}. The label may have expired or been cancelled.`,
        );
      }
      throw err;
    }
  }

  if (!buffer || buffer.byteLength === 0) {
    throw new UnprocessableEntityError(
      "The carrier returned an empty shipping label.",
    );
  }
  return { buffer, format };
}
