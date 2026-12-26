import { and, eq, inArray } from "drizzle-orm";
import { shipmentCommands, shipments, type DbClient } from "@openbase/database";
import {
  CoreIntegrationProvider,
  parseShipmentMetadata,
  type ShipmentMetadata,
} from "@openbase/contracts";
import {
  defaultRegistry,
  type CourierProposalAndPickupCapability,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import { UnprocessableEntityError } from "../../lib/errors/domain-errors";

const EXTERNAL_MSG =
  "This shipment was created outside Wysylam z Allegro and its label cannot be downloaded automatically.";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isNativeShipmentId(
  value: string,
  registry: IntegrationRegistry = defaultRegistry,
): boolean {
  const checker = registry.getPlugin(CoreIntegrationProvider.ALLEGRO_WZA)
    ?.courierExtras?.isNativeShipmentId;
  if (checker) {
    return checker(value);
  }
  return UUID_REGEX.test(value.trim());
}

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
    isNativeShipmentId(row.externalShipmentId)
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
    parsed.createdShipmentIds.some((id) => isNativeShipmentId(id)) ||
    isNativeShipmentId(shipment.externalShipmentId)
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
  readonly registry?: IntegrationRegistry;
}): Promise<WzaShipmentIdLookup> {
  const reg = params.registry ?? defaultRegistry;
  const parsed = parseShipmentMetadata(params.metadata);
  const created = parsed.createdShipmentIds.filter((id) =>
    isNativeShipmentId(id, reg),
  );
  if (created.length > 0)
    return { ids: created, pending: [], fromCommands: false };
  if (isNativeShipmentId(params.externalShipmentId, reg)) {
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
        typeof id === "string" && isNativeShipmentId(id, reg),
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
  readonly courierExtras: CourierProposalAndPickupCapability;
  readonly credentials: Record<string, unknown>;
  readonly accountId: string;
  readonly shipmentRow: {
    readonly id: string;
    readonly metadata: ShipmentMetadata;
  };
  readonly pending: readonly WzaCommandRow[];
  readonly registry?: IntegrationRegistry;
}): Promise<readonly string[]> {
  const {
    db,
    courierExtras,
    credentials,
    accountId,
    shipmentRow,
    pending,
    registry = defaultRegistry,
  } = params;
  if (!courierExtras.getShipmentCommandStatus) {
    throw new UnprocessableEntityError(EXTERNAL_MSG);
  }
  const resolved: string[] = [];
  let stillInProgress = false;

  for (const cmd of pending) {
    const status = await courierExtras.getShipmentCommandStatus(
      credentials,
      cmd.commandId,
    );
    if (
      status.status === "SUCCESS" &&
      status.shipmentId &&
      isNativeShipmentId(status.shipmentId, registry)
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
        "Courier rejected shipment creation.";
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
        ? "Courier is still generating this shipment. Try again in a few seconds."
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
