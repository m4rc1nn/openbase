import {
  LabelFormat,
  type CreateShipmentPayload,
  type IntegrationConfig,
  type PickupPoint,
  type ShipmentResult,
  type TrackingStatus,
} from "@openbase/contracts";
import {
  ClientPool,
  IntegrationNotFoundError,
  type CourierAdapter,
  type CourierCreatedBoundShipment,
  type CourierCreateBoundShipmentsInput,
  type CourierParcelTrackingItem,
  type SearchPickupPointsParams,
} from "@openbase/integrations-core";
import { ErliApiError, ErliClient } from "./client/index";
import {
  erliCredentialsValidator,
  inferErliCarrierFromMethodId,
  isErliBrokeredDeliveryMethod,
  isErliParcelId,
  mapErliParcelStatusToState,
  type ErliCreateParcelItemInput,
  type ErliCredentials,
  type ErliParcel,
} from "./schemas/index";

const DEFAULT_PACKAGE_DIMENSIONS_MM = {
  width: 200,
  length: 200,
  height: 100,
} as const;

const MIN_DIMENSION_MM = 1;
const MAX_DIMENSION_MM = 2000;
const MIN_WEIGHT_G = 10;
const MAX_WEIGHT_G = 700000;

function toErliDimensionMm(cm: number, label: string): number {
  const mm = Math.round(cm * 10);
  if (!Number.isFinite(mm) || mm < MIN_DIMENSION_MM || mm > MAX_DIMENSION_MM) {
    throw new ErliApiError(
      "createBoundShipments",
      422,
      "Unprocessable Entity",
      `Parcel ${label} (${cm} cm) is outside Erli limits (${MIN_DIMENSION_MM}-${MAX_DIMENSION_MM} mm).`,
    );
  }
  return mm;
}

function toErliWeightG(kg: number): number {
  const g = Math.round(kg * 1000);
  if (!Number.isFinite(g) || g < MIN_WEIGHT_G || g > MAX_WEIGHT_G) {
    throw new ErliApiError(
      "createBoundShipments",
      422,
      "Unprocessable Entity",
      `Parcel weight (${kg} kg) is outside Erli limits (${MIN_WEIGHT_G}-${MAX_WEIGHT_G} g).`,
    );
  }
  return g;
}

function parsePostingPointId(
  config: IntegrationConfig | undefined,
): number | undefined {
  if (!config) {
    return undefined;
  }
  const raw = config["defaultPostingPointId"];
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1) {
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^[1-9]\d*$/.test(trimmed)) {
      return Number(trimmed);
    }
  }
  return undefined;
}

function buildAdditionalInformation(
  reference: string | undefined,
  config: IntegrationConfig | undefined,
): string | undefined {
  const templateRaw =
    typeof config?.["additionalInformationTemplate"] === "string"
      ? config["additionalInformationTemplate"].trim()
      : "";
  const ref = reference?.trim() ?? "";

  let resolved = "";
  if (templateRaw) {
    resolved = templateRaw.replaceAll("{{orderNumber}}", ref).trim();
  } else if (ref) {
    resolved = ref;
  }

  if (resolved.length < 3) {
    return undefined;
  }
  return resolved.slice(0, 100);
}

function toErliParcelPayload(
  input: CourierCreateBoundShipmentsInput,
): readonly ErliCreateParcelItemInput[] {
  const postingPointId = parsePostingPointId(input.config);
  const additionalInformation = buildAdditionalInformation(
    input.reference ?? input.externalOrderId,
    input.config,
  );

  return input.packages.map((pkg) => {
    const dimensions = pkg.dimensions
      ? {
          width: toErliDimensionMm(pkg.dimensions.widthCm, "width"),
          length: toErliDimensionMm(pkg.dimensions.lengthCm, "length"),
          height: toErliDimensionMm(pkg.dimensions.heightCm, "height"),
          weight: toErliWeightG(pkg.weightKg),
        }
      : {
          ...DEFAULT_PACKAGE_DIMENSIONS_MM,
          weight: toErliWeightG(pkg.weightKg),
        };

    return {
      orderId: input.externalOrderId,
      dimensions,
      shipping: {
        typeId: input.deliveryMethodId,
        ...(postingPointId !== undefined ? { postingPointId } : {}),
        ...(additionalInformation ? { additionalInformation } : {}),
      },
      integrationSource: "shopApi",
    };
  });
}

export class ErliShippingCourierAdapter implements CourierAdapter {
  readonly id = "ERLI_SHIPPING";
  readonly name = "Przesyłki z ERLI";
  readonly supportedFormats = [LabelFormat.PDF];
  readonly trackingBatchSize = 50;

  private readonly pool: ClientPool<ErliClient, ErliCredentials>;
  private readonly pollAttempts: number;
  private readonly pollDelayMs: number;

  constructor(options?: {
    readonly fetcher?: typeof fetch;
    readonly pollAttempts?: number;
    readonly pollDelayMs?: number;
  }) {
    this.pollAttempts = options?.pollAttempts ?? 3;
    this.pollDelayMs = options?.pollDelayMs ?? 500;
    this.pool = new ClientPool<ErliClient, ErliCredentials>({
      create: (credentials) =>
        new ErliClient({
          apiKey: credentials.apiKey,
          baseUrl: credentials.baseUrl,
          fetcher: options?.fetcher,
        }),
      getKey: (credentials) =>
        `${credentials.baseUrl || "default"}:${credentials.integrationId ?? credentials.accountId ?? "default"}`,
    });
  }

  private getClient(credentials: Record<string, unknown>): ErliClient {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Linked Erli Marketplace credentials",
    );
    const client = this.pool.get(validated);
    client.base.setApiKey(validated.apiKey);
    return client;
  }

  async validateCredentials(
    credentials: Record<string, unknown>,
  ): Promise<boolean> {
    return erliCredentialsValidator.check(credentials);
  }

  async searchPickupPoints(
    _credentials: Record<string, unknown>,
    _params: SearchPickupPointsParams,
  ): Promise<PickupPoint[]> {
    return [];
  }

  async createBoundShipments(
    credentials: Record<string, unknown>,
    input: CourierCreateBoundShipmentsInput,
  ): Promise<CourierCreatedBoundShipment> {
    const deliveryMethodId = input.deliveryMethodId.trim();
    if (!isErliBrokeredDeliveryMethod(deliveryMethodId)) {
      throw new ErliApiError(
        "createBoundShipments",
        422,
        "Unprocessable Entity",
        `Delivery method '${deliveryMethodId || "unknown"}' is not an Erli-brokered shipping method.`,
      );
    }

    const client = this.getClient(credentials);
    const items = toErliParcelPayload({ ...input, deliveryMethodId });
    const created = await client.shipping.createParcels(items);

    const createdIds = created
      .map((parcel) => parcel.id)
      .filter((id): id is number => typeof id === "number");

    if (createdIds.length === 0) {
      throw new ErliApiError(
        "createBoundShipments",
        502,
        "Bad Gateway",
        "Erli did not return any parcel IDs.",
      );
    }

    let parcelsWithTracking: readonly ErliParcel[] = created;
    const firstId = createdIds[0];
    if (firstId === undefined) {
      throw new ErliApiError(
        "createBoundShipments",
        502,
        "Bad Gateway",
        "Erli did not return a primary parcel ID.",
      );
    }

    const findPrimaryTracking = (list: readonly ErliParcel[]): string | null =>
      list.find((parcel) => parcel.id === firstId)?.trackingNumber?.trim() ||
      null;

    let primaryTracking = findPrimaryTracking(parcelsWithTracking);

    for (
      let attempt = 0;
      !primaryTracking && attempt < this.pollAttempts;
      attempt += 1
    ) {
      if (this.pollDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.pollDelayMs));
      }
      try {
        const searched = await client.shipping.searchParcels({
          field: "id",
          operator: "in",
          value: createdIds,
        });
        if (searched.length > 0) {
          parcelsWithTracking = searched;
          primaryTracking = findPrimaryTracking(searched);
        }
      } catch {
        // Parcels are already created on Erli; never fail dispatch on a transient tracking poll error.
        break;
      }
    }

    const byId = new Map<number, ErliParcel>();
    for (const parcel of parcelsWithTracking) {
      if (typeof parcel.id === "number") {
        byId.set(parcel.id, parcel);
      }
    }

    return {
      shipmentId: String(firstId),
      trackingNumber: primaryTracking ?? "PENDING",
      carrier: inferErliCarrierFromMethodId(deliveryMethodId),
      labelFormat: LabelFormat.PDF,
      packages: createdIds.map((id, idx) => ({
        packageIndex: idx,
        shipmentId: String(id),
        waybill: byId.get(id)?.trackingNumber?.trim() || null,
      })),
    };
  }

  async createShipment(
    _credentials: Record<string, unknown>,
    _payload: CreateShipmentPayload,
  ): Promise<ShipmentResult> {
    throw new ErliApiError(
      "createShipment",
      400,
      "Bad Request",
      "Use createBoundShipments for Erli Shipping parcels.",
    );
  }

  async cancelShipment(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<void> {
    const trimmed = shipmentId.trim();
    if (!isErliParcelId(trimmed)) {
      throw new ErliApiError(
        "cancelShipment",
        400,
        "Bad Request",
        `Invalid Erli parcel ID '${shipmentId}'.`,
      );
    }
    const client = this.getClient(credentials);
    await client.shipping.cancelParcel(trimmed);
  }

  async downloadLabelBuffers(
    credentials: Record<string, unknown>,
    shipmentIds: readonly string[],
  ): Promise<readonly Buffer[]> {
    const numericIds = shipmentIds
      .map((id) => id.trim())
      .filter(isErliParcelId)
      .map((id) => Number(id));

    if (numericIds.length === 0) {
      throw new IntegrationNotFoundError(
        "ERLI_SHIPPING",
        "downloadLabelBuffers",
        "No valid Erli parcel IDs were provided for label download.",
      );
    }

    const client = this.getClient(credentials);
    const parcels =
      numericIds.length === 1 && numericIds[0] !== undefined
        ? [await client.shipping.getParcel(String(numericIds[0]))]
        : await client.shipping.searchParcels({
            field: "id",
            operator: "in",
            value: numericIds,
          });

    const uniqueIds = [...new Set(numericIds)];
    const parcelsById = new Map<number, ErliParcel>();
    for (const parcel of parcels) {
      if (typeof parcel.id === "number") {
        parcelsById.set(parcel.id, parcel);
      }
    }

    const missingOrUnready: number[] = [];
    const waybillUrls: string[] = [];
    for (const id of uniqueIds) {
      const parcel = parcelsById.get(id);
      const urls = (parcel?.shipping.waybills ?? [])
        .map((url) => url.trim())
        .filter((url) => url.length > 0);
      if (!parcel || urls.length === 0) {
        missingOrUnready.push(id);
        continue;
      }
      for (const url of urls) {
        if (!waybillUrls.includes(url)) {
          waybillUrls.push(url);
        }
      }
    }

    if (missingOrUnready.length > 0 || waybillUrls.length === 0) {
      throw new IntegrationNotFoundError(
        "ERLI_SHIPPING",
        "downloadLabelBuffers",
        `Erli has not generated shipping labels for all parcels yet (missing: ${missingOrUnready.join(", ")}). Please try again in a moment.`,
      );
    }

    const buffers: Buffer[] = [];
    for (const url of waybillUrls) {
      buffers.push(await client.shipping.downloadDocumentPdf(url));
    }
    return buffers;
  }

  async downloadLabel(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<{ readonly buffer: Buffer; readonly format: LabelFormat }> {
    const buffers = await this.downloadLabelBuffers(credentials, [shipmentId]);
    const first = buffers[0];
    if (!first) {
      throw new IntegrationNotFoundError(
        "ERLI_SHIPPING",
        "downloadLabel",
        `Shipping label for Erli parcel '${shipmentId}' is not available.`,
      );
    }
    return { buffer: first, format: LabelFormat.PDF };
  }

  async downloadProtocolPdf(
    credentials: Record<string, unknown>,
    shipmentIds: readonly string[],
  ): Promise<Buffer> {
    const validIds = shipmentIds.map((id) => id.trim()).filter(isErliParcelId);
    if (validIds.length === 0) {
      throw new ErliApiError(
        "downloadProtocolPdf",
        400,
        "Bad Request",
        "No valid Erli parcel IDs were provided for pickup protocol download.",
      );
    }
    const client = this.getClient(credentials);
    const protocol = await client.shipping.getPickupProtocols(validIds);
    return client.shipping.downloadDocumentPdf(protocol.url);
  }

  async getBatchParcelTracking(
    credentials: Record<string, unknown>,
    parcelIds: readonly string[],
  ): Promise<readonly CourierParcelTrackingItem[]> {
    const numericIds = parcelIds
      .map((id) => id.trim())
      .filter(isErliParcelId)
      .map((id) => Number(id));

    if (numericIds.length === 0) {
      return [];
    }

    const client = this.getClient(credentials);
    const parcels = await client.shipping.searchParcels({
      field: "id",
      operator: "in",
      value: numericIds,
    });

    const results: CourierParcelTrackingItem[] = [];
    for (const parcel of parcels) {
      if (typeof parcel.id !== "number") {
        continue;
      }
      const state = mapErliParcelStatusToState(parcel.status);
      const normalizedStatus = state.isDelivered
        ? "DELIVERED"
        : state.isReturned
          ? "RETURNED"
          : state.isCancelled
            ? "CANCELLED"
            : state.isInTransit
              ? "IN_TRANSIT"
              : "CREATED";
      const lastChange =
        parcel.statusHistory && parcel.statusHistory.length > 0
          ? parcel.statusHistory[parcel.statusHistory.length - 1]?.changed
          : undefined;
      results.push({
        shipmentId: String(parcel.id),
        trackingNumber: parcel.trackingNumber?.trim() || null,
        status: normalizedStatus,
        statusDescription: parcel.status,
        timestamp: lastChange || parcel.updatedAt || parcel.createdAt,
        isDelivered: state.isDelivered,
        isReturned: state.isReturned,
        isCancelled: state.isCancelled,
      });
    }
    return results;
  }

  async getTrackingStatus(
    credentials: Record<string, unknown>,
    trackingNumber: string,
  ): Promise<TrackingStatus> {
    if (!isErliParcelId(trackingNumber)) {
      throw new ErliApiError(
        "getTrackingStatus",
        400,
        "Bad Request",
        "Erli tracking lookup requires a numeric parcel ID.",
      );
    }
    const items = await this.getBatchParcelTracking(credentials, [
      trackingNumber,
    ]);
    const first = items[0];
    if (!first) {
      throw new IntegrationNotFoundError(
        "ERLI_SHIPPING",
        "getTrackingStatus",
        `Erli parcel '${trackingNumber}' was not found.`,
      );
    }
    return {
      trackingNumber: first.trackingNumber ?? trackingNumber,
      status: first.status,
      timestamp: first.timestamp,
      isDelivered: first.isDelivered,
    };
  }

  destroy(): void {
    this.pool.destroy();
  }
}
