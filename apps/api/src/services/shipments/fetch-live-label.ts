import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { integrations, type DbClient } from "@openbase/database";
import {
  LabelFormat,
  isBoundCourierShipmentSource,
  parseShipmentMetadata,
  resolveIntegrationBaseUrl,
  type ShipmentMetadata,
} from "@openbase/contracts";
import {
  IntegrationAuthorizationError,
  IntegrationNotFoundError,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { CredentialVault } from "@openbase/security";
import { UnprocessableEntityError } from "../../lib/errors/domain-errors";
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

const LABEL_FORMAT_MAP: Readonly<Record<"PDF" | "ZPL" | "EPL", LabelFormat>> = {
  PDF: LabelFormat.PDF,
  ZPL: LabelFormat.ZPL,
  EPL: LabelFormat.EPL,
};

function toLabelFormat(format: "PDF" | "ZPL" | "EPL" | null): LabelFormat {
  return format ? LABEL_FORMAT_MAP[format] : LabelFormat.PDF;
}

async function mergePdfBuffers(buffers: readonly Buffer[]): Promise<Buffer> {
  if (buffers.length === 1 && buffers[0]) {
    return buffers[0];
  }
  const merged = await PDFDocument.create();
  for (const buf of buffers) {
    const doc = await PDFDocument.load(buf);
    const pages = await merged.copyPages(doc, doc.getPageIndices());
    for (const page of pages) {
      merged.addPage(page);
    }
  }
  return Buffer.from(await merged.save());
}

export async function fetchLiveShipmentLabel(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly accountId: string;
  readonly shipmentRow: LiveLabelShipmentRow;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): Promise<{ readonly buffer: Buffer; readonly format: LabelFormat }> {
  const { db, getVault, registry, accountId, shipmentRow, env } = params;
  const parsedMeta = parseShipmentMetadata(shipmentRow.metadata);
  const source = parsedMeta.source;

  let buffer: Buffer;
  let format: LabelFormat;

  if (source === "ERLI_SHIPPING" || source === "ERLI_EXISTING") {
    const targetIds =
      parsedMeta.createdShipmentIds.length > 0
        ? parsedMeta.createdShipmentIds
        : [shipmentRow.externalShipmentId];
    const savedMarketplaceId =
      shipmentRow.metadata.linkedMarketplaceIntegrationId?.trim() || undefined;
    const { decryptedCredentials, courierAdapter, courierExtras } =
      await resolveWzaContextByIntegrationId({
        db,
        getVault,
        registry,
        accountId,
        integrationId: savedMarketplaceId ?? shipmentRow.integrationId,
        mode: savedMarketplaceId
          ? "marketplace"
          : isBoundCourierShipmentSource(source)
            ? "wza"
            : "marketplace",
        allowInactiveCourier: true,
        env,
      });

    try {
      if (courierExtras.downloadLabelBuffers) {
        const buffers = await courierExtras.downloadLabelBuffers(
          decryptedCredentials,
          targetIds,
          LabelFormat.PDF,
        );
        buffer = await mergePdfBuffers(buffers);
        format = LabelFormat.PDF;
      } else if (courierExtras.downloadBatchLabels) {
        const result = await courierExtras.downloadBatchLabels(
          decryptedCredentials,
          targetIds,
          LabelFormat.PDF,
        );
        buffer = result.buffer;
        format = result.format;
      } else if (courierAdapter.downloadLabel && targetIds[0]) {
        const result = await courierAdapter.downloadLabel(
          decryptedCredentials,
          targetIds[0],
          LabelFormat.PDF,
        );
        buffer = result.buffer;
        format = result.format;
      } else {
        throw new UnprocessableEntityError(
          `Automatic label retrieval is not supported for carrier '${shipmentRow.carrier}'.`,
        );
      }
    } catch (err: unknown) {
      if (err instanceof UnprocessableEntityError) throw err;
      if (err instanceof IntegrationAuthorizationError) {
        throw new UnprocessableEntityError(
          "Linked marketplace integration lacks permission to download shipping labels. Check your API key in Integrations.",
        );
      }
      if (err instanceof IntegrationNotFoundError) {
        throw new UnprocessableEntityError(
          err.message ||
            "Could not retrieve the shipping label from the carrier. The label may not be ready yet or may have expired.",
        );
      }
      throw err;
    }
  } else if (source === "ALLEGRO_WZA" || source === "ALLEGRO_EXISTING") {
    const lookup = await lookupWzaShipmentIds({
      db,
      accountId,
      orderId: shipmentRow.orderId,
      externalShipmentId: shipmentRow.externalShipmentId,
      metadata: shipmentRow.metadata,
      registry,
    });
    const { decryptedCredentials, courierAdapter, courierExtras } =
      await resolveWzaContextByIntegrationId({
        db,
        getVault,
        registry,
        accountId,
        integrationId: shipmentRow.integrationId,
        mode: source === "ALLEGRO_WZA" ? "wza" : "marketplace",
        allowInactiveCourier: true,
        env,
      });

    try {
      const wzaIds =
        lookup.ids.length > 0
          ? lookup.ids
          : await pollPendingWzaCommands({
              db,
              courierExtras,
              credentials: decryptedCredentials,
              accountId,
              shipmentRow,
              pending: lookup.pending,
              registry,
            });
      if (courierExtras.downloadBatchLabels) {
        const result = await courierExtras.downloadBatchLabels(
          decryptedCredentials,
          wzaIds,
          LabelFormat.PDF,
        );
        buffer = result.buffer;
        format = result.format;
      } else if (courierAdapter.downloadLabel && wzaIds[0]) {
        const result = await courierAdapter.downloadLabel(
          decryptedCredentials,
          wzaIds[0],
          LabelFormat.PDF,
        );
        buffer = result.buffer;
        format = result.format;
      } else {
        throw new UnprocessableEntityError(
          `Automatic label retrieval is not supported for carrier '${shipmentRow.carrier}'.`,
        );
      }
    } catch (err: unknown) {
      if (err instanceof UnprocessableEntityError) throw err;
      if (err instanceof IntegrationAuthorizationError) {
        throw new UnprocessableEntityError(
          "Linked marketplace integration lacks permission to download shipping labels. Re-authorize in Integrations.",
        );
      }
      if (err instanceof IntegrationNotFoundError) {
        throw new UnprocessableEntityError(
          "Could not retrieve the shipping label from the carrier. The label may have expired or been cancelled.",
        );
      }
      throw err;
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
