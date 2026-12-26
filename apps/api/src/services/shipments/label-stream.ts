import { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import type { AuthContext } from "@openbase/authorization";
import { LabelFormat } from "@openbase/contracts";
import { orders, shipments, type DbClient } from "@openbase/database";
import type { IntegrationRegistry } from "@openbase/integrations-core";
import type { CredentialVault } from "@openbase/security";
import { NotFoundError } from "../../lib/errors/domain-errors";
import type { AllegroOAuthClientConfig } from "./allegro-credentials";
import { fetchLiveShipmentLabel } from "./fetch-live-label";

export interface ShipmentLabelStream {
  stream: Readable;
  contentType: string;
  contentLength?: number;
  filename: string;
}

export interface BatchShipmentLabelsStream extends ShipmentLabelStream {
  mergedCount: number;
  skippedCount: number;
}

function toAsciiSlug(value: string, maxLength: number): string {
  const slug = value
    .replace(/Ł/g, "L")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength);
  return slug.length > 0 ? slug : "zamowienie";
}

function sanitizeLabelExtension(format: string | null | undefined): string {
  const cleaned = (format ?? "pdf")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return cleaned.length > 0 ? cleaned : "pdf";
}

function resolveLabelContentType(format: string | null): string {
  switch (format) {
    case "PDF":
      return "application/pdf";
    case "ZPL":
      return "application/zpl";
    case "EPL":
      return "application/epl";
    default:
      return "application/octet-stream";
  }
}

function buildHumanLabelFilename(
  externalOrderId: string | null | undefined,
  customerName: string | null | undefined,
  fallbackOrderId: string,
  ext: string,
): string {
  const orderSlug = toAsciiSlug(externalOrderId ?? fallbackOrderId, 32);
  const customerSlug = customerName ? toAsciiSlug(customerName, 24) : "";
  return customerSlug
    ? `etykieta-${orderSlug}-${customerSlug}.${ext}`
    : `etykieta-${orderSlug}.${ext}`;
}

export async function getShipmentLabelStream(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly auth: AuthContext;
  readonly orderId: string;
  readonly allegroOAuth?: AllegroOAuthClientConfig;
}): Promise<ShipmentLabelStream> {
  const { db, getVault, registry, auth, orderId, allegroOAuth } = params;
  const [shipmentRow] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.orderId, orderId),
        eq(shipments.accountId, auth.accountId),
        isNull(shipments.cancelledAt),
      ),
    )
    .orderBy(desc(shipments.createdAt))
    .limit(1);

  if (!shipmentRow) {
    throw new NotFoundError(`No shipping label found for order '${orderId}'.`);
  }

  const [orderRow] = await db
    .select({
      externalOrderId: orders.externalOrderId,
      customerName: orders.customerName,
    })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.accountId, auth.accountId)))
    .limit(1);

  const live = await fetchLiveShipmentLabel({
    db,
    getVault,
    registry,
    accountId: auth.accountId,
    shipmentRow,
    allegroOAuth,
  });

  return {
    stream: Readable.from(live.buffer),
    contentType: resolveLabelContentType(live.format),
    contentLength: live.buffer.byteLength,
    filename: buildHumanLabelFilename(
      orderRow?.externalOrderId,
      orderRow?.customerName,
      orderId,
      sanitizeLabelExtension(live.format),
    ),
  };
}

export async function getBatchShipmentLabelsStream(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly auth: AuthContext;
  readonly orderIds: readonly string[];
  readonly allegroOAuth?: AllegroOAuthClientConfig;
}): Promise<BatchShipmentLabelsStream> {
  const { db, getVault, registry, auth, orderIds, allegroOAuth } = params;
  const shipmentRows = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.accountId, auth.accountId),
        inArray(shipments.orderId, [...orderIds]),
        isNull(shipments.cancelledAt),
      ),
    )
    .orderBy(desc(shipments.createdAt));

  const latestByOrderId = new Map<string, typeof shipments.$inferSelect>();
  for (const row of shipmentRows) {
    if (!latestByOrderId.has(row.orderId))
      latestByOrderId.set(row.orderId, row);
  }

  const mergedDoc = await PDFDocument.create();
  let mergedCount = 0;
  let skippedCount = 0;

  for (const orderId of orderIds) {
    const shipmentRow = latestByOrderId.get(orderId);
    if (
      !shipmentRow ||
      (shipmentRow.labelFormat && shipmentRow.labelFormat !== "PDF")
    ) {
      skippedCount += 1;
      continue;
    }
    try {
      const live = await fetchLiveShipmentLabel({
        db,
        getVault,
        registry,
        accountId: auth.accountId,
        shipmentRow,
        allegroOAuth,
      });
      if (live.format !== LabelFormat.PDF) {
        skippedCount += 1;
        continue;
      }
      const sourceDoc = await PDFDocument.load(live.buffer);
      const pages = await mergedDoc.copyPages(
        sourceDoc,
        sourceDoc.getPageIndices(),
      );
      for (const page of pages) mergedDoc.addPage(page);
      mergedCount += 1;
    } catch (err: unknown) {
      skippedCount += 1;
      process.stderr.write(
        `${JSON.stringify({
          level: "warn",
          component: "label-stream",
          orderId,
          shipmentId: shipmentRow.id,
          error: err instanceof Error ? err.message : String(err),
        })}\n`,
      );
    }
  }

  if (mergedCount === 0) {
    throw new NotFoundError(
      "No printable PDF shipping labels were found for the selected orders.",
    );
  }

  const mergedBuffer = Buffer.from(await mergedDoc.save());
  return {
    stream: Readable.from(mergedBuffer),
    contentType: "application/pdf",
    contentLength: mergedBuffer.byteLength,
    filename: "etykiety-zbiorcze-100x150.pdf",
    mergedCount,
    skippedCount,
  };
}
