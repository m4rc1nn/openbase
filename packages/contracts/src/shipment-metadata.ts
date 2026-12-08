export interface ParsedShipmentMetadata {
  readonly source: string;
  readonly createdShipmentIds: readonly string[];
  readonly packages: readonly Record<string, unknown>[];
  readonly carrierId: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses a shipment's JSONB `metadata` boundary object into a strongly typed
 * structure so callers do not repeat `typeof` / `Array.isArray` probes.
 */
export function parseShipmentMetadata(raw: unknown): ParsedShipmentMetadata {
  const meta = isPlainRecord(raw) ? raw : {};

  const source =
    typeof meta["source"] === "string" && meta["source"].trim().length > 0
      ? meta["source"].trim()
      : "DIRECT_COURIER";

  const createdShipmentIds = Array.isArray(meta["createdShipmentIds"])
    ? meta["createdShipmentIds"]
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    : [];

  const packages = Array.isArray(meta["packages"])
    ? meta["packages"].filter(isPlainRecord)
    : [];

  const rawCarrierId = meta["carrierId"] ?? meta["allegroCarrierId"];
  const carrierId =
    typeof rawCarrierId === "string" && rawCarrierId.trim().length > 0
      ? rawCarrierId.trim()
      : null;

  return {
    source,
    createdShipmentIds,
    packages,
    carrierId,
  };
}
