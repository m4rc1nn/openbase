import { and, eq, inArray } from "drizzle-orm";
import { shipmentCommands, shipments, type DbClient } from "@openbase/database";
import {
  parseShipmentMetadata,
  type ShipmentMetadata,
} from "@openbase/contracts";
import {
  isAllegroWzaShipmentUuid,
  type AllegroWzaCourierAdapter,
} from "@openbase/integration-allegro";
import { UnprocessableEntityError } from "../../lib/errors/domain-errors";

const EXTERNAL_MSG =
  "This shipment was created outside Wysylam z Allegro and its label cannot be downloaded automatically.";

interface WzaCommandRow {
  readonly id: string;
  readonly commandId: string;
  readonly status: string;
  readonly externalShipmentId: string | null;
}

function isRecoverableCommand(row: {
  readonly commandId: string;
  readonly status: string;
  readonly externalShipmentId: string | null;
}): boolean {
  if (
    row.status === "SUCCESS" &&
    typeof row.externalShipmentId === "string" &&
    isAllegroWzaShipmentUuid(row.externalShipmentId)
  ) {
    return true;
  }
  return row.status === "IN_PROGRESS" && row.commandId.trim().length > 0;
}

export function isShipmentLabelDownloadable(shipment: {
  readonly externalShipmentId: string;
  readonly metadata: ShipmentMetadata;
  readonly cancelledAt: Date | null;
}): boolean {
  if (shipment.cancelledAt !== null) return false;
  const parsed = parseShipmentMetadata(shipment.metadata);
  if (parsed.source !== "ALLEGRO_EXISTING") return true;
  return (
    parsed.createdShipmentIds.some(isAllegroWzaShipmentUuid) ||
    isAllegroWzaShipmentUuid(shipment.externalShipmentId)
  );
}

async function findOrderWzaCommands(
  db: DbClient,
  accountId: string,
  orderId: string,
): Promise<readonly WzaCommandRow[]> {
  return db
    .select({
      id: shipmentCommands.id,
      commandId: shipmentCommands.commandId,
      status: shipmentCommands.status,
      externalShipmentId: shipmentCommands.externalShipmentId,
    })
    .from(shipmentCommands)
    .where(
      and(
        eq(shipmentCommands.accountId, accountId),
        eq(shipmentCommands.orderId, orderId),
        inArray(shipmentCommands.status, ["SUCCESS", "IN_PROGRESS"]),
      ),
    )
    .limit(10);
}

export async function hasRecoverableWzaCommandForOrder(
  db: DbClient,
  accountId: string,
  orderId: string,
): Promise<boolean> {
  const rows = await findOrderWzaCommands(db, accountId, orderId);
  return rows.some(isRecoverableCommand);
}

export async function findOrderIdsWithRecoverableWzaCommands(
  db: DbClient,
  accountId: string,
  orderIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const result = new Set<string>();
  if (orderIds.length === 0) return result;
  const rows = await db
    .select({
      orderId: shipmentCommands.orderId,
      commandId: shipmentCommands.commandId,
      status: shipmentCommands.status,
      externalShipmentId: shipmentCommands.externalShipmentId,
    })
    .from(shipmentCommands)
    .where(
      and(
        eq(shipmentCommands.accountId, accountId),
        inArray(shipmentCommands.orderId, [...orderIds]),
        inArray(shipmentCommands.status, ["SUCCESS", "IN_PROGRESS"]),
      ),
    );
  for (const row of rows) {
    if (isRecoverableCommand(row)) result.add(row.orderId);
  }
  return result;
}

export interface WzaShipmentIdLookup {
  readonly ids: readonly string[];
  readonly pending: readonly WzaCommandRow[];
  readonly fromCommands: boolean;
}

export async function lookupWzaShipmentIds(params: {
  readonly db: DbClient;
  readonly accountId: string;
  readonly orderId: string;
  readonly externalShipmentId: string;
  readonly metadata: ShipmentMetadata;
}): Promise<WzaShipmentIdLookup> {
  const parsed = parseShipmentMetadata(params.metadata);
  const created = parsed.createdShipmentIds.filter(isAllegroWzaShipmentUuid);
  if (created.length > 0)
    return { ids: created, pending: [], fromCommands: false };
  if (isAllegroWzaShipmentUuid(params.externalShipmentId)) {
    return {
      ids: [params.externalShipmentId],
      pending: [],
      fromCommands: false,
    };
  }
  const cmds = await findOrderWzaCommands(
    params.db,
    params.accountId,
    params.orderId,
  );
  const succeeded = cmds
    .filter((r) => r.status === "SUCCESS")
    .map((r) => r.externalShipmentId)
    .filter(
      (id): id is string =>
        typeof id === "string" && isAllegroWzaShipmentUuid(id),
    );
  if (succeeded.length > 0)
    return { ids: succeeded, pending: [], fromCommands: true };
  const pending = cmds.filter(
    (r) => r.status === "IN_PROGRESS" && r.commandId.trim().length > 0,
  );
  if (pending.length === 0) throw new UnprocessableEntityError(EXTERNAL_MSG);
  return { ids: [], pending, fromCommands: true };
}

export async function pollPendingWzaCommands(params: {
  readonly db: DbClient;
  readonly wzaAdapter: AllegroWzaCourierAdapter;
  readonly credentials: Record<string, unknown>;
  readonly accountId: string;
  readonly shipmentRow: {
    readonly id: string;
    readonly metadata: ShipmentMetadata;
  };
  readonly pending: readonly WzaCommandRow[];
}): Promise<readonly string[]> {
  const { db, wzaAdapter, credentials, accountId, shipmentRow, pending } =
    params;
  const resolved: string[] = [];
  let stillInProgress = false;

  for (const cmd of pending) {
    const status = await wzaAdapter.getCreateShipmentCommandStatus(
      credentials,
      cmd.commandId,
    );
    if (
      status.status === "SUCCESS" &&
      status.shipmentId &&
      isAllegroWzaShipmentUuid(status.shipmentId)
    ) {
      resolved.push(status.shipmentId);
      await db
        .update(shipmentCommands)
        .set({
          status: "SUCCESS",
          externalShipmentId: status.shipmentId,
          errorMessage: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(shipmentCommands.accountId, accountId),
            eq(shipmentCommands.id, cmd.id),
          ),
        )
        .catch(() => undefined);
    } else if (status.status === "ERROR") {
      const msg =
        status.errors?.[0]?.message ??
        status.errors?.[0]?.details ??
        "Allegro WzA rejected shipment creation.";
      await db
        .update(shipmentCommands)
        .set({
          status: "ERROR",
          errorMessage: msg.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(shipmentCommands.accountId, accountId),
            eq(shipmentCommands.id, cmd.id),
          ),
        )
        .catch(() => undefined);
    } else {
      stillInProgress = true;
    }
  }

  if (resolved.length === 0) {
    throw new UnprocessableEntityError(
      stillInProgress
        ? "Allegro is still generating this shipment. Try again in a few seconds."
        : EXTERNAL_MSG,
    );
  }
  await db
    .update(shipments)
    .set({
      metadata: { ...shipmentRow.metadata, createdShipmentIds: resolved },
      updatedAt: new Date(),
    })
    .where(
      and(eq(shipments.id, shipmentRow.id), eq(shipments.accountId, accountId)),
    )
    .catch(() => undefined);
  return resolved;
}
