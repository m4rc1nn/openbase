import { createHash, randomUUID } from "node:crypto";
import { ApplicationFailure } from "@temporalio/activity";
import {
  AddressSchema,
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  LabelFormat,
  OrderStatus,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  type Address,
  type CreateShipmentPayload,
} from "@openbase/contracts";
import {
  AllegroApiError,
  AllegroAuthorizationError,
  AllegroMarketplaceAdapter,
  AllegroWzaCourierAdapter,
  extractAllegroPackageWaybills,
  isAllegroWzaShipmentUuid,
  toAllegroWzaAddressParty,
  type AllegroDeliveryOption,
  type AllegroWzaAddressParty,
  type AllegroWzaPackageSpec,
} from "@openbase/integration-allegro";
import {
  and,
  eq,
  fulfillOrderInventoryInTx,
  inArray,
  isNull,
  or,
  orders,
  integrations,
  auditLogs,
  orderStatusHistory,
  outboxEvents,
  shipmentCommands,
  shipments,
} from "@openbase/database";
import {
  createSchemaValidator,
  evaluateCourierEligibilityForOrder,
  formatCourierIneligibilityMessage,
  isRecord,
  resolveEffectiveParentIntegrationId,
} from "@openbase/integrations-core";
import { buildShipmentLabelObjectKey } from "@openbase/storage";
import { getActivityContext, type ActivityContext } from "./context";
import {
  resolveIntegrationRuntimeCredentials,
  withFreshIntegrationCredentials,
} from "./credentials";

export interface CourierDimensions {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightKg: number;
}

export interface CourierPackageInput extends CourierDimensions {
  type?: "PACKAGE" | "DOX" | "PALLET" | "OTHER";
  textOnLabel?: string;
}

export type ShipmentCreationSource =
  "ALLEGRO_EXISTING" | "ALLEGRO_WZA" | "DIRECT_COURIER";

export interface CreateCourierShipmentActivityInput {
  orderId: string;
  packageIndex?: number;
  idempotencyKey: string;
  dispatchWorkflowId?: string;
  dimensions: CourierDimensions;
  packages?: readonly CourierPackageInput[];
  courierIntegrationId?: string;
  courierProvider?: string;
  codAmount?: number;
  codCurrency?: string;
}

export interface ConfirmOrderDispatchedActivityInput {
  orderId: string;
  reason?: string;
  actorId?: string;
  actorType?: string;
}

export interface ConfirmOrderDispatchedResult {
  orderId: string;
  transitioned: boolean;
  fulfilledCount: number;
}

export interface CourierShipmentResult {
  shipmentRecordId: string;
  shipmentId: string;
  trackingNumber: string;
  trackingUrl: string;
  carrier: string;
  labelObjectKey: string | null;
  labelFormat: LabelFormat | null;
  labelSizeBytes: number | null;
  source: ShipmentCreationSource;
  createdByOperation: boolean;
  createdShipmentIds: readonly string[];
}

export interface PersistShipmentDetailsActivityInput {
  orderId: string;
  shipment: CourierShipmentResult;
}

export interface UpdateMarketplaceFulfillmentActivityInput {
  orderId: string;
  trackingNumber: string;
  carrier: string;
  shipmentSource?: ShipmentCreationSource;
}

export interface CancelCourierShipmentActivityInput {
  orderId: string;
  shipmentId: string;
  reason?: string;
  courierIntegrationId?: string;
  courierProvider?: string;
  source?: ShipmentCreationSource;
  createdByOperation?: boolean;
  createdShipmentIds?: readonly string[];
  dispatchIdempotencyKey?: string;
}

export interface RecordCompensationFailureActivityInput {
  orderId: string;
  shipmentId: string;
  error: string;
  occurredAt: string;
}

const addressValidator = createSchemaValidator(AddressSchema);

const LABEL_FORMATS: ReadonlySet<unknown> = new Set(Object.values(LabelFormat));

function isLabelFormat(value: unknown): value is LabelFormat {
  return LABEL_FORMATS.has(value);
}

function resolveLabelContentType(format: LabelFormat): string {
  switch (format) {
    case LabelFormat.PDF:
      return "application/pdf";
    case LabelFormat.ZPL:
      return "application/zpl";
    case LabelFormat.EPL:
      return "application/epl";
  }
}

const FALLBACK_SENDER_ADDRESS: Address = {
  name: "OpenBase Warehouse",
  company: "OpenBase Warehouse",
  street: "Magazynowa",
  buildingNumber: "10",
  postalCode: "00-001",
  city: "Warszawa",
  countryCode: "PL",
  phoneNumber: "+48123456789",
  email: "warehouse@openbase.local",
};

export function resolveSenderAddress(
  config: Record<string, unknown>,
  isProduction: boolean = process.env.NODE_ENV === "production",
): Address {
  if (addressValidator.check(config.senderAddress)) {
    return config.senderAddress;
  }
  if (config.sandbox === true || !isProduction) {
    return FALLBACK_SENDER_ADDRESS;
  }
  throw ApplicationFailure.nonRetryable(
    "Courier integration is missing a valid config.senderAddress for production shipments.",
    "MissingSenderAddressError",
  );
}

function toDeterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function isAllegroCommandAlreadyExistsError(err: unknown): boolean {
  if (!(err instanceof AllegroApiError)) {
    return false;
  }
  if (err.status !== 400 && err.status !== 409) {
    return false;
  }
  const msg = err.message.toLowerCase();
  return (
    msg.includes("już istnieje") ||
    msg.includes("juz istnieje") ||
    msg.includes("already exists")
  );
}

function formatStreetWithNumber(address: Address): string {
  return address.apartmentNumber
    ? `${address.street} ${address.buildingNumber}/${address.apartmentNumber}`
    : `${address.street} ${address.buildingNumber}`;
}

function toWzaPackageSpec(
  pkg: CourierPackageInput,
  fallbackTextOnLabel?: string,
): AllegroWzaPackageSpec {
  const textOnLabel = pkg.textOnLabel?.trim() || fallbackTextOnLabel;
  return {
    type: pkg.type ?? "PACKAGE",
    weight: {
      value: pkg.weightKg.toFixed(2),
      unit: "KILOGRAMS",
    },
    length: {
      value: String(Math.max(1, Math.round(pkg.lengthMm / 10))),
      unit: "CENTIMETER",
    },
    width: {
      value: String(Math.max(1, Math.round(pkg.widthMm / 10))),
      unit: "CENTIMETER",
    },
    height: {
      value: String(Math.max(1, Math.round(pkg.heightMm / 10))),
      unit: "CENTIMETER",
    },
    ...(textOnLabel ? { textOnLabel } : {}),
  };
}

function resolveOptionMethodId(opt: AllegroDeliveryOption): string | null {
  return opt.deliveryMethodId ?? opt.id?.deliveryMethodId ?? null;
}

function resolveOptionCredentialsId(opt: AllegroDeliveryOption): string | null {
  return opt.credentialsId ?? opt.id?.credentialsId ?? null;
}

function resolveWzaSenderParty(
  wzaConfig: Record<string, unknown>,
  suggestedSender:
    | {
        readonly name?: string | null;
        readonly company?: string | null;
        readonly street?: string | null;
        readonly postCode?: string | null;
        readonly postalCode?: string | null;
        readonly city?: string | null;
        readonly countryCode?: string | null;
        readonly email?: string | null;
        readonly phone?: string | null;
      }
    | null
    | undefined,
): AllegroWzaAddressParty {
  if (addressValidator.check(wzaConfig["senderAddress"])) {
    return toAllegroWzaAddressParty(wzaConfig["senderAddress"]);
  }
  if (suggestedSender && suggestedSender.street && suggestedSender.city) {
    return {
      name:
        suggestedSender.name?.trim() ||
        suggestedSender.company?.trim() ||
        FALLBACK_SENDER_ADDRESS.name,
      ...(suggestedSender.company?.trim()
        ? { company: suggestedSender.company.trim() }
        : {}),
      street: suggestedSender.street.trim(),
      postalCode:
        suggestedSender.postCode?.trim() ||
        suggestedSender.postalCode?.trim() ||
        FALLBACK_SENDER_ADDRESS.postalCode,
      city: suggestedSender.city.trim(),
      countryCode: suggestedSender.countryCode?.trim() || "PL",
      email: suggestedSender.email?.trim() || "warehouse@openbase.local",
      phone: suggestedSender.phone?.trim() || "+48123456789",
    };
  }
  return toAllegroWzaAddressParty(resolveSenderAddress(wzaConfig));
}

function filterValidAdditionalServices(
  configured: unknown,
  suggested: readonly string[] | null | undefined,
  option: AllegroDeliveryOption | undefined,
): string[] {
  const allowedIds = new Set(
    (option?.additionalServices ?? []).map((svc) => svc.id),
  );
  const merged = new Set<string>(suggested ?? []);
  if (Array.isArray(configured)) {
    for (const item of configured) {
      if (typeof item === "string" && item.trim().length > 0) {
        const trimmed = item.trim();
        if (allowedIds.size === 0 || allowedIds.has(trimmed)) {
          merged.add(trimmed);
        }
      }
    }
  }
  return Array.from(merged);
}

function filterValidAdditionalProperties(
  configured: unknown,
  suggested: Readonly<Record<string, string>> | null | undefined,
  option: AllegroDeliveryOption | undefined,
): Record<string, string> {
  const optionProps = new Map(
    (option?.additionalProperties ?? []).map((prop) => [prop.id, prop]),
  );
  const result: Record<string, string> = { ...(suggested ?? {}) };
  if (isRecord(configured)) {
    for (const [key, value] of Object.entries(configured)) {
      if (typeof value !== "string" || value.trim().length === 0) {
        continue;
      }
      const propMeta = optionProps.get(key);
      if (!propMeta) {
        continue;
      }
      const allowedValues = propMeta.options ?? [];
      if (allowedValues.length > 0 && !allowedValues.includes(value)) {
        continue;
      }
      result[key] = value;
    }
  }
  return result;
}

export async function createCourierShipment(
  context: ActivityContext,
  input: CreateCourierShipmentActivityInput,
): Promise<CourierShipmentResult> {
  const { db, vault, registry, storage } = context;

  if (!db || !vault) {
    throw ApplicationFailure.nonRetryable(
      "Required context services (db, vault) unavailable in createCourierShipment.",
      "ContextUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    throw ApplicationFailure.nonRetryable(
      `Order '${input.orderId}' was not found.`,
      "OrderNotFoundError",
    );
  }

  const [existingByIdempotency] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.idempotencyKey, input.idempotencyKey),
      ),
    );

  let effectiveIdempotencyKey = input.idempotencyKey;
  let activeByIdempotency =
    existingByIdempotency && !existingByIdempotency.cancelledAt
      ? existingByIdempotency
      : undefined;

  if (existingByIdempotency?.cancelledAt) {
    effectiveIdempotencyKey = input.dispatchWorkflowId
      ? `${input.idempotencyKey}:${input.dispatchWorkflowId}`
      : `${input.idempotencyKey}:${Date.now()}`;

    const [retryByEffectiveKey] = await db
      .select()
      .from(shipments)
      .where(
        and(
          eq(shipments.accountId, order.accountId),
          eq(shipments.idempotencyKey, effectiveIdempotencyKey),
          isNull(shipments.cancelledAt),
        ),
      );
    activeByIdempotency = retryByEffectiveKey;
  }

  if (activeByIdempotency) {
    const existingMeta = isRecord(activeByIdempotency.metadata)
      ? activeByIdempotency.metadata
      : {};
    const existingSource =
      existingMeta["source"] === "ALLEGRO_EXISTING" ||
      existingMeta["source"] === "ALLEGRO_WZA"
        ? existingMeta["source"]
        : "DIRECT_COURIER";
    const existingCreatedIds = Array.isArray(existingMeta["createdShipmentIds"])
      ? existingMeta["createdShipmentIds"].filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        )
      : [activeByIdempotency.externalShipmentId];
    return {
      shipmentRecordId: activeByIdempotency.id,
      shipmentId: activeByIdempotency.externalShipmentId,
      trackingNumber: activeByIdempotency.trackingNumber,
      trackingUrl: activeByIdempotency.trackingUrl ?? "",
      carrier: activeByIdempotency.carrier,
      labelObjectKey: activeByIdempotency.labelObjectKey,
      labelFormat: isLabelFormat(activeByIdempotency.labelFormat)
        ? activeByIdempotency.labelFormat
        : null,
      labelSizeBytes: activeByIdempotency.labelSizeBytes,
      source: existingSource,
      createdByOperation: existingSource !== "ALLEGRO_EXISTING",
      createdShipmentIds:
        existingSource === "ALLEGRO_EXISTING" ? [] : existingCreatedIds,
    };
  }

  const [existingActiveForOrder] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.orderId, order.id),
        isNull(shipments.cancelledAt),
      ),
    );

  if (existingActiveForOrder) {
    const existingMeta = isRecord(existingActiveForOrder.metadata)
      ? existingActiveForOrder.metadata
      : {};
    const existingSource =
      existingMeta["source"] === "ALLEGRO_EXISTING" ||
      existingMeta["source"] === "ALLEGRO_WZA"
        ? existingMeta["source"]
        : "DIRECT_COURIER";
    const existingCreatedIds = Array.isArray(existingMeta["createdShipmentIds"])
      ? existingMeta["createdShipmentIds"].filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        )
      : [existingActiveForOrder.externalShipmentId];
    return {
      shipmentRecordId: existingActiveForOrder.id,
      shipmentId: existingActiveForOrder.externalShipmentId,
      trackingNumber: existingActiveForOrder.trackingNumber,
      trackingUrl: existingActiveForOrder.trackingUrl ?? "",
      carrier: existingActiveForOrder.carrier,
      labelObjectKey: existingActiveForOrder.labelObjectKey,
      labelFormat: isLabelFormat(existingActiveForOrder.labelFormat)
        ? existingActiveForOrder.labelFormat
        : null,
      labelSizeBytes: existingActiveForOrder.labelSizeBytes,
      source: existingSource,
      createdByOperation: existingSource !== "ALLEGRO_EXISTING",
      createdShipmentIds:
        existingSource === "ALLEGRO_EXISTING" ? [] : existingCreatedIds,
    };
  }

  if (
    order.status === "CANCELLED" ||
    order.status === "RETURNED" ||
    order.status === "DISPATCHED"
  ) {
    throw ApplicationFailure.nonRetryable(
      `Cannot create shipment label for order '${order.id}' in status '${order.status}'.`,
      "InvalidOrderStatusError",
    );
  }

  if (parseOrderMarketplaceConflict(order.metadata)) {
    throw ApplicationFailure.nonRetryable(
      `Order '${order.id}' has an unresolved marketplace cancellation conflict.`,
      "MarketplaceConflictError",
    );
  }

  // Priority 1: Reuse existing Allegro shipment without creating a duplicate
  const [orderIntegration] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, order.integrationId),
        eq(integrations.accountId, order.accountId),
      ),
    );

  const registeredMarketplace =
    typeof registry.getMarketplace === "function"
      ? registry.getMarketplace("ALLEGRO")
      : undefined;
  const allegroAdapter =
    registeredMarketplace instanceof AllegroMarketplaceAdapter
      ? registeredMarketplace
      : new AllegroMarketplaceAdapter();

  if (
    orderIntegration &&
    orderIntegration.status === IntegrationStatus.ACTIVE &&
    orderIntegration.provider.toUpperCase() === "ALLEGRO"
  ) {
    try {
      const existingResult = await withFreshIntegrationCredentials(
        db,
        vault,
        orderIntegration,
        async (freshAllegroCreds): Promise<CourierShipmentResult | null> => {
          const existingAllegroShipments =
            await allegroAdapter.getExistingOrderShipments(
              freshAllegroCreds,
              order.externalOrderId,
            );
          const firstExisting = existingAllegroShipments.find(
            (s) => s.waybill.trim().length > 0,
          );

          if (!firstExisting) {
            return null;
          }

          const externalShipmentId =
            firstExisting.id?.trim() || firstExisting.waybill.trim();
          if (!isAllegroWzaShipmentUuid(externalShipmentId)) {
            const existingSuccessCommands = await db
              .select({
                externalShipmentId: shipmentCommands.externalShipmentId,
              })
              .from(shipmentCommands)
              .where(
                and(
                  eq(shipmentCommands.accountId, order.accountId),
                  eq(shipmentCommands.orderId, order.id),
                  eq(shipmentCommands.status, "SUCCESS"),
                ),
              )
              .limit(5);
            if (
              existingSuccessCommands.some(
                (cmd) =>
                  cmd.externalShipmentId &&
                  isAllegroWzaShipmentUuid(cmd.externalShipmentId),
              )
            ) {
              return null;
            }
          }

          let labelObjectKey: string | null = null;
          let labelFormat: LabelFormat | null = null;
          let labelSizeBytes: number | null = null;

          if (isAllegroWzaShipmentUuid(externalShipmentId) && storage) {
            try {
              const pdfBuffer = await allegroAdapter.downloadWzaLabelA6Pdf(
                freshAllegroCreds,
                [externalShipmentId],
              );
              const objectKey = buildShipmentLabelObjectKey({
                accountId: order.accountId,
                orderId: order.id,
                shipmentId: externalShipmentId,
                labelFormat: LabelFormat.PDF,
              });
              const stored = await storage.putObject({
                key: objectKey,
                body: pdfBuffer,
                contentType: resolveLabelContentType(LabelFormat.PDF),
                metadata: {
                  accountId: order.accountId,
                  orderId: order.id,
                  shipmentId: externalShipmentId,
                },
              });
              labelObjectKey = stored.key;
              labelFormat = LabelFormat.PDF;
              labelSizeBytes = stored.sizeBytes;
            } catch {
              // Tracking sync still succeeds even if existing shipment PDF cannot be fetched via WzA.
            }
          }

          const carrier =
            firstExisting.carrierName?.trim() ||
            firstExisting.carrierId?.trim() ||
            "ALLEGRO";
          const [inserted] = await db
            .insert(shipments)
            .values({
              accountId: order.accountId,
              orderId: order.id,
              integrationId: orderIntegration.id,
              idempotencyKey: effectiveIdempotencyKey,
              carrier,
              externalShipmentId,
              trackingNumber: firstExisting.waybill,
              trackingUrl: null,
              status: "CREATED",
              labelObjectKey,
              labelFormat,
              labelSizeBytes,
              metadata: { source: "ALLEGRO_EXISTING" },
            })
            .returning({ id: shipments.id });

          return {
            shipmentRecordId: inserted?.id ?? externalShipmentId,
            shipmentId: externalShipmentId,
            trackingNumber: firstExisting.waybill,
            trackingUrl: "",
            carrier,
            labelObjectKey,
            labelFormat,
            labelSizeBytes,
            source: "ALLEGRO_EXISTING",
            createdByOperation: false,
            createdShipmentIds: [],
          };
        },
      );
      if (existingResult) {
        return existingResult;
      }
    } catch (err: unknown) {
      const isAllegroAuthError =
        err instanceof AllegroAuthorizationError ||
        (err instanceof ApplicationFailure &&
          err.type === "AllegroAuthorizationError");
      if (isAllegroAuthError) {
        if (!input.courierIntegrationId) {
          throw ApplicationFailure.nonRetryable(
            "Allegro integration lacks 'allegro:api:shipments:read' / 'allegro:api:shipments:write' OAuth scopes. Re-authorize Allegro or select a direct courier connector.",
            "AllegroShipmentScopeError",
          );
        }
      } else if (err instanceof ApplicationFailure) {
        throw err;
      } else if (!input.courierIntegrationId) {
        throw err;
      }
    }
  }

  // Priority 2: Dedicated ALLEGRO_WZA COURIER integration (using linked Marketplace OAuth2)
  const fallbackProvider = (input.courierProvider || "INPOST").toUpperCase();
  let prefetchedCourierIntegration:
    typeof integrations.$inferSelect | undefined;
  if (input.courierIntegrationId) {
    const [found] = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.id, input.courierIntegrationId),
          eq(integrations.accountId, order.accountId),
        ),
      );
    if (!found) {
      throw ApplicationFailure.nonRetryable(
        `Courier integration '${input.courierIntegrationId}' was not found for account '${order.accountId}'.`,
        "CourierNotFoundError",
      );
    }
    const eligibility = evaluateCourierEligibilityForOrder({
      courier: found,
      orderIntegration,
      orderIntegrationId: order.integrationId,
    });
    if (!eligibility.eligible) {
      const errorType =
        eligibility.reason === "PARENT_MISMATCH" ||
        eligibility.reason === "PARENT_PROVIDER_MISMATCH"
          ? "CourierAccountMismatchError"
          : "CourierIneligibleError";
      throw ApplicationFailure.nonRetryable(
        formatCourierIneligibilityMessage(eligibility.reason),
        errorType,
      );
    }
    prefetchedCourierIntegration = found;
  }

  let wzaIntegration: typeof integrations.$inferSelect | undefined =
    prefetchedCourierIntegration?.provider.toUpperCase() ===
    CoreIntegrationProvider.ALLEGRO_WZA
      ? prefetchedCourierIntegration
      : undefined;

  const hasExplicitDirectCourier =
    Boolean(input.courierIntegrationId) ||
    (Boolean(input.courierProvider) &&
      input.courierProvider?.toUpperCase() !==
        CoreIntegrationProvider.ALLEGRO_WZA);
  const shouldUseImplicitWza =
    !wzaIntegration &&
    !hasExplicitDirectCourier &&
    (input.courierProvider?.toUpperCase() ===
      CoreIntegrationProvider.ALLEGRO_WZA ||
      orderIntegration?.provider.toUpperCase() === "ALLEGRO");

  if (shouldUseImplicitWza) {
    const [defaultWza] = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.accountId, order.accountId),
          eq(integrations.type, IntegrationType.COURIER),
          eq(integrations.provider, CoreIntegrationProvider.ALLEGRO_WZA),
          eq(integrations.status, IntegrationStatus.ACTIVE),
          eq(integrations.parentIntegrationId, order.integrationId),
        ),
      );
    if (!defaultWza) {
      throw ApplicationFailure.nonRetryable(
        `No active ALLEGRO_WZA courier integration is linked to Allegro marketplace '${order.integrationId}' for account '${order.accountId}'. Select a courier explicitly or connect ALLEGRO_WZA.`,
        "CourierNotFoundError",
      );
    }
    wzaIntegration = defaultWza;
  }

  if (wzaIntegration) {
    const wzaConfig = isRecord(wzaIntegration.config)
      ? wzaIntegration.config
      : {};
    const linkedId = resolveEffectiveParentIntegrationId(wzaIntegration) ?? "";

    if (!linkedId) {
      throw ApplicationFailure.nonRetryable(
        `ALLEGRO_WZA integration '${wzaIntegration.id}' is missing parentIntegrationId.`,
        "InvalidWzaLinkError",
      );
    }

    if (linkedId !== order.integrationId) {
      throw ApplicationFailure.nonRetryable(
        `ALLEGRO_WZA integration '${wzaIntegration.id}' is linked to marketplace '${linkedId}', not order marketplace '${order.integrationId}'.`,
        "CourierAccountMismatchError",
      );
    }

    const [linkedMarketplace] = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.id, linkedId),
          eq(integrations.accountId, order.accountId),
          eq(integrations.type, IntegrationType.MARKETPLACE),
          eq(integrations.provider, CoreIntegrationProvider.ALLEGRO),
          eq(integrations.status, IntegrationStatus.ACTIVE),
        ),
      )
      .limit(1);

    if (!linkedMarketplace) {
      throw ApplicationFailure.nonRetryable(
        `Linked active ALLEGRO marketplace integration '${linkedId}' was not found for account '${order.accountId}'.`,
        "InvalidWzaLinkError",
      );
    }

    const registeredWza = registry.getCourier(
      CoreIntegrationProvider.ALLEGRO_WZA,
    );
    const wzaAdapter =
      registeredWza instanceof AllegroWzaCourierAdapter
        ? registeredWza
        : new AllegroWzaCourierAdapter();

    const normalizedPackages: readonly CourierPackageInput[] =
      input.packages && input.packages.length > 0
        ? input.packages
        : [input.dimensions];

    if (normalizedPackages.length > 10) {
      throw ApplicationFailure.nonRetryable(
        "Allegro WzA supports at most 10 packages per dispatch.",
        "TooManyPackagesError",
      );
    }

    try {
      return await withFreshIntegrationCredentials(
        db,
        vault,
        linkedMarketplace,
        async (freshAllegroCreds): Promise<CourierShipmentResult> => {
          const proposals = await wzaAdapter.getDeliveryProposals(
            freshAllegroCreds,
            order.externalOrderId,
          );
          const suggested = proposals.suggestedInput;
          const options = proposals.deliveryOptions ?? [];
          const configuredCredsId =
            typeof wzaConfig["wzaCredentialsId"] === "string"
              ? wzaConfig["wzaCredentialsId"].trim()
              : undefined;
          const suggestedMethodId = suggested?.deliveryMethodId?.trim() || "";

          const matchedOption =
            (suggestedMethodId && configuredCredsId
              ? options.find(
                  (opt) =>
                    resolveOptionMethodId(opt) === suggestedMethodId &&
                    resolveOptionCredentialsId(opt) === configuredCredsId,
                )
              : undefined) ??
            (suggestedMethodId
              ? options.find(
                  (opt) => resolveOptionMethodId(opt) === suggestedMethodId,
                )
              : undefined) ??
            options[0];

          const resolvedMethodId =
            (matchedOption ? resolveOptionMethodId(matchedOption) : null) ??
            (suggestedMethodId || undefined);
          const resolvedCredsId =
            configuredCredsId ??
            (matchedOption
              ? resolveOptionCredentialsId(matchedOption)
              : null) ??
            suggested?.credentialsId ??
            null;

          // COD strictly from suggestedInput.cashOnDelivery (never order.totalGross)
          const suggestedCod = suggested?.cashOnDelivery;
          const codAmountNum =
            suggestedCod &&
            suggestedCod.amount !== null &&
            suggestedCod.amount !== undefined
              ? Number.parseFloat(String(suggestedCod.amount))
              : 0;
          const hasCod = Number.isFinite(codAmountNum) && codAmountNum > 0;
          const codCurrency = suggestedCod?.currency?.trim() || "PLN";

          let cashOnDeliveryPayload:
            | {
                readonly amount: string;
                readonly currency: string;
                readonly iban?: string;
                readonly ownerName?: string;
              }
            | undefined;
          let insurancePayload:
            | {
                readonly amount: string;
                readonly currency: string;
              }
            | undefined;

          if (hasCod) {
            const codLimitRaw = matchedOption?.cashOnDelivery?.limit?.amount;
            const codLimitNum =
              codLimitRaw !== null && codLimitRaw !== undefined
                ? Number.parseFloat(String(codLimitRaw))
                : Number.POSITIVE_INFINITY;
            if (Number.isFinite(codLimitNum) && codAmountNum > codLimitNum) {
              throw ApplicationFailure.nonRetryable(
                `COD amount ${codAmountNum.toFixed(2)} ${codCurrency} exceeds delivery option limit (${codLimitNum.toFixed(2)}).`,
                "InvalidCodAmountError",
              );
            }

            const codIban =
              typeof wzaConfig["codIban"] === "string"
                ? wzaConfig["codIban"].replace(/\s+/g, "").toUpperCase()
                : "";
            const codOwnerName =
              typeof wzaConfig["codOwnerName"] === "string"
                ? wzaConfig["codOwnerName"].trim()
                : "";
            const forceRequireIban =
              matchedOption?.cashOnDelivery?.forceRequireIban === true;

            if (forceRequireIban && codIban.length === 0) {
              throw ApplicationFailure.nonRetryable(
                "Selected Allegro WzA delivery option requires codIban configured on the ALLEGRO_WZA integration.",
                "InvalidCodAmountError",
              );
            }

            const suggestedInsNum =
              suggested?.insurance?.amount !== null &&
              suggested?.insurance?.amount !== undefined
                ? Number.parseFloat(String(suggested.insurance.amount))
                : 0;
            const insAmountNum = Math.max(
              codAmountNum,
              Number.isFinite(suggestedInsNum) ? suggestedInsNum : 0,
            );
            const insLimitRaw = matchedOption?.insurance?.limit?.amount;
            const insLimitNum =
              insLimitRaw !== null && insLimitRaw !== undefined
                ? Number.parseFloat(String(insLimitRaw))
                : Number.POSITIVE_INFINITY;
            if (Number.isFinite(insLimitNum) && insAmountNum > insLimitNum) {
              throw ApplicationFailure.nonRetryable(
                `Insurance amount ${insAmountNum.toFixed(2)} exceeds delivery option limit (${insLimitNum.toFixed(2)}).`,
                "InvalidCodAmountError",
              );
            }

            cashOnDeliveryPayload = {
              amount: codAmountNum.toFixed(2),
              currency: codCurrency,
              ...(codIban ? { iban: codIban } : {}),
              ...(codOwnerName ? { ownerName: codOwnerName } : {}),
            };
            insurancePayload = {
              amount: insAmountNum.toFixed(2),
              currency: suggested?.insurance?.currency?.trim() || codCurrency,
            };
          } else if (
            suggested?.insurance?.amount !== null &&
            suggested?.insurance?.amount !== undefined
          ) {
            const insNum = Number.parseFloat(
              String(suggested.insurance.amount),
            );
            if (Number.isFinite(insNum) && insNum > 0) {
              insurancePayload = {
                amount: insNum.toFixed(2),
                currency: suggested.insurance.currency?.trim() || "PLN",
              };
            }
          }

          const additionalServices = filterValidAdditionalServices(
            wzaConfig["defaultAdditionalServices"],
            suggested?.additionalServices,
            matchedOption,
          );
          const additionalProperties = filterValidAdditionalProperties(
            wzaConfig["defaultAdditionalProperties"],
            suggested?.additionalProperties,
            matchedOption,
          );

          const senderParty = resolveWzaSenderParty(
            wzaConfig,
            suggested?.sender,
          );
          const receiverParty: AllegroWzaAddressParty = {
            name: order.deliveryAddress.name,
            ...(order.deliveryAddress.company
              ? { company: order.deliveryAddress.company }
              : {}),
            street: formatStreetWithNumber(order.deliveryAddress),
            postalCode: order.deliveryAddress.postalCode,
            city: order.deliveryAddress.city,
            countryCode: order.deliveryAddress.countryCode,
            email:
              order.deliveryAddress.email ??
              order.customerEmail ??
              "buyer@allegro.pl",
            phone:
              order.deliveryAddress.phoneNumber ??
              order.customerPhone ??
              "+48123456789",
            ...(order.pickupPointId ? { point: order.pickupPointId } : {}),
          };

          const rawTemplate =
            typeof wzaConfig["textOnLabelTemplate"] === "string"
              ? wzaConfig["textOnLabelTemplate"].trim()
              : "";
          const defaultTextOnLabel = rawTemplate
            ? rawTemplate.replace(/\{\{orderNumber\}\}/g, order.externalOrderId)
            : undefined;

          const carrierId =
            matchedOption?.carrierId?.trim().toUpperCase() || "";
          const isDpdMultiPackage =
            carrierId === "DPD" || normalizedPackages.length === 1;
          const commandGroups: readonly (readonly CourierPackageInput[])[] =
            isDpdMultiPackage
              ? [normalizedPackages]
              : normalizedPackages.map((pkg) => [pkg]);

          const createdShipmentIds: string[] = [];
          const extractedPackages: Array<{
            readonly packageIndex: number;
            readonly carrierId: string | null;
            readonly carrierWaybill: string | null;
            readonly shipmentId: string;
          }> = [];
          let resolvedCarrierName = carrierId || "ALLEGRO_WZA";

          for (
            let groupIndex = 0;
            groupIndex < commandGroups.length;
            groupIndex += 1
          ) {
            const groupPackages = commandGroups[groupIndex] ?? [];
            let activeCommandKey = effectiveIdempotencyKey;
            let activeCommandId = toDeterministicUuid(
              `${activeCommandKey}:pkg:${groupIndex}`,
            );
            let cmdRow: typeof shipmentCommands.$inferSelect | undefined;

            for (let attemptIdx = 0; attemptIdx < 50; attemptIdx += 1) {
              activeCommandKey =
                attemptIdx === 0
                  ? effectiveIdempotencyKey
                  : `${effectiveIdempotencyKey}:attempt:${attemptIdx}`;
              activeCommandId = toDeterministicUuid(
                `${activeCommandKey}:pkg:${groupIndex}`,
              );

              const [foundCmd] = await db
                .select()
                .from(shipmentCommands)
                .where(
                  and(
                    eq(shipmentCommands.accountId, order.accountId),
                    eq(
                      shipmentCommands.dispatchIdempotencyKey,
                      activeCommandKey,
                    ),
                    eq(shipmentCommands.packageIndex, groupIndex),
                  ),
                )
                .limit(1);

              if (!foundCmd) {
                cmdRow = undefined;
                break;
              }

              if (
                foundCmd.status !== "ERROR" &&
                foundCmd.status !== "CANCELLED"
              ) {
                cmdRow = foundCmd;
                break;
              }
            }

            if (!cmdRow) {
              const [insertedCmd] = await db
                .insert(shipmentCommands)
                .values({
                  accountId: order.accountId,
                  orderId: order.id,
                  integrationId: wzaIntegration.id,
                  dispatchIdempotencyKey: activeCommandKey,
                  packageIndex: groupIndex,
                  commandId: activeCommandId,
                  status: "PENDING",
                })
                .onConflictDoNothing()
                .returning();

              if (insertedCmd) {
                cmdRow = insertedCmd;
              } else {
                const [raced] = await db
                  .select()
                  .from(shipmentCommands)
                  .where(
                    and(
                      eq(shipmentCommands.accountId, order.accountId),
                      eq(
                        shipmentCommands.dispatchIdempotencyKey,
                        activeCommandKey,
                      ),
                      eq(shipmentCommands.packageIndex, groupIndex),
                    ),
                  )
                  .limit(1);
                cmdRow = raced;
              }
            }

            if (
              cmdRow &&
              cmdRow.status === "SUCCESS" &&
              cmdRow.externalShipmentId
            ) {
              createdShipmentIds.push(cmdRow.externalShipmentId);
              if (cmdRow.carrierId) {
                resolvedCarrierName = cmdRow.carrierId;
              }
              const savedTracking = Array.isArray(cmdRow.trackingNumbers)
                ? cmdRow.trackingNumbers
                : [];
              for (let idx = 0; idx < groupPackages.length; idx += 1) {
                extractedPackages.push({
                  packageIndex: extractedPackages.length,
                  carrierId: cmdRow.carrierId ?? null,
                  carrierWaybill: savedTracking[idx] ?? null,
                  shipmentId: cmdRow.externalShipmentId,
                });
              }
              continue;
            }

            let commandStatus;
            const isResumingInProgress = cmdRow?.status === "IN_PROGRESS";
            let commandAccepted = isResumingInProgress;
            const commandIdToPoll =
              isResumingInProgress && cmdRow
                ? cmdRow.commandId
                : activeCommandId;

            try {
              if (isResumingInProgress && cmdRow) {
                commandStatus = await wzaAdapter.getCreateShipmentCommandStatus(
                  freshAllegroCreds,
                  commandIdToPoll,
                );
              } else {
                await db
                  .update(shipmentCommands)
                  .set({
                    status: "IN_PROGRESS",
                    errorMessage: null,
                    updatedAt: new Date(),
                  })
                  .where(
                    and(
                      eq(shipmentCommands.accountId, order.accountId),
                      eq(shipmentCommands.commandId, commandIdToPoll),
                    ),
                  );

                try {
                  commandStatus = await wzaAdapter.createWzaShipmentCommand(
                    freshAllegroCreds,
                    {
                      commandId: commandIdToPoll,
                      ...(resolvedMethodId
                        ? { deliveryMethodId: resolvedMethodId }
                        : {}),
                      credentialsId: resolvedCredsId,
                      sender: senderParty,
                      receiver: receiverParty,
                      referenceNumber:
                        commandGroups.length > 1
                          ? `${order.externalOrderId}-${groupIndex + 1}`
                          : order.externalOrderId,
                      packages: groupPackages.map((pkg) =>
                        toWzaPackageSpec(pkg, defaultTextOnLabel),
                      ),
                      ...(additionalServices.length > 0
                        ? { additionalServices }
                        : {}),
                      ...(Object.keys(additionalProperties).length > 0
                        ? { additionalProperties }
                        : {}),
                      ...(cashOnDeliveryPayload
                        ? { cashOnDelivery: cashOnDeliveryPayload }
                        : {}),
                      ...(insurancePayload
                        ? { insurance: insurancePayload }
                        : {}),
                      labelFormat: "PDF",
                    },
                  );
                  commandAccepted = true;
                } catch (postErr) {
                  if (isAllegroCommandAlreadyExistsError(postErr)) {
                    commandAccepted = true;
                    commandStatus =
                      await wzaAdapter.getCreateShipmentCommandStatus(
                        freshAllegroCreds,
                        commandIdToPoll,
                      );
                  } else {
                    throw postErr;
                  }
                }
              }

              for (
                let attempt = 0;
                attempt < 15 &&
                (!commandStatus.status ||
                  commandStatus.status === "IN_PROGRESS");
                attempt += 1
              ) {
                await new Promise((resolve) => setTimeout(resolve, 1000));
                commandStatus = await wzaAdapter.getCreateShipmentCommandStatus(
                  freshAllegroCreds,
                  commandIdToPoll,
                );
              }
            } catch (wzaErr) {
              const errMsg =
                wzaErr instanceof Error ? wzaErr.message : String(wzaErr);
              const isDeterministicClientError =
                wzaErr instanceof AllegroApiError &&
                (wzaErr.status === 400 ||
                  wzaErr.status === 404 ||
                  wzaErr.status === 422);

              if (isDeterministicClientError) {
                await db
                  .update(shipmentCommands)
                  .set({
                    status: "ERROR",
                    errorMessage: errMsg.slice(0, 500),
                    updatedAt: new Date(),
                  })
                  .where(
                    and(
                      eq(shipmentCommands.accountId, order.accountId),
                      eq(shipmentCommands.commandId, commandIdToPoll),
                    ),
                  );
              } else if (!commandAccepted) {
                await db
                  .update(shipmentCommands)
                  .set({
                    status: "PENDING",
                    errorMessage: errMsg.slice(0, 500),
                    updatedAt: new Date(),
                  })
                  .where(
                    and(
                      eq(shipmentCommands.accountId, order.accountId),
                      eq(shipmentCommands.commandId, commandIdToPoll),
                    ),
                  );
              }

              if (isDeterministicClientError) {
                throw ApplicationFailure.nonRetryable(
                  errMsg,
                  "AllegroWzaClientError",
                );
              }
              throw wzaErr;
            }

            if (commandStatus.status === "ERROR") {
              const firstErr = commandStatus.errors?.[0];
              const errMsg =
                firstErr?.message ??
                firstErr?.details ??
                "Allegro WzA rejected shipment creation.";
              await db
                .update(shipmentCommands)
                .set({
                  status: "ERROR",
                  errorMessage: errMsg.slice(0, 500),
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(shipmentCommands.accountId, order.accountId),
                    eq(shipmentCommands.commandId, commandIdToPoll),
                  ),
                );
              throw ApplicationFailure.nonRetryable(
                errMsg,
                "AllegroWzaClientError",
              );
            }

            if (!commandStatus.shipmentId) {
              await db
                .update(shipmentCommands)
                .set({
                  status: "IN_PROGRESS",
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(shipmentCommands.accountId, order.accountId),
                    eq(shipmentCommands.commandId, commandIdToPoll),
                  ),
                );
              throw new AllegroApiError(
                "createWzaShipmentCommand",
                503,
                "Service Unavailable",
                "Allegro WzA shipment command is still IN_PROGRESS; retrying status poll.",
              );
            }

            const details = await wzaAdapter.getShipmentDetails(
              freshAllegroCreds,
              commandStatus.shipmentId,
            );
            const extracted = extractAllegroPackageWaybills(details);
            const detailsCarrier =
              extracted.find((e) => e.carrierId)?.carrierId ??
              details.carrier?.trim() ??
              (carrierId || "ALLEGRO_WZA");
            resolvedCarrierName = detailsCarrier;

            const trackingList = extracted
              .map((e) => e.carrierWaybill)
              .filter((w): w is string => Boolean(w));

            await db
              .update(shipmentCommands)
              .set({
                status: "SUCCESS",
                externalShipmentId: commandStatus.shipmentId,
                carrierId: detailsCarrier,
                trackingNumbers: trackingList,
                errorMessage: null,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(shipmentCommands.accountId, order.accountId),
                  eq(shipmentCommands.commandId, commandIdToPoll),
                ),
              );

            createdShipmentIds.push(commandStatus.shipmentId);
            for (const pkgInfo of extracted) {
              extractedPackages.push({
                packageIndex: extractedPackages.length,
                carrierId: pkgInfo.carrierId ?? detailsCarrier,
                carrierWaybill: pkgInfo.carrierWaybill,
                shipmentId: commandStatus.shipmentId,
              });
            }
          }

          const labelPdf = await wzaAdapter.downloadWzaLabelA6Pdf(
            freshAllegroCreds,
            createdShipmentIds,
          );
          const primaryShipmentId = createdShipmentIds[0] ?? "";
          const objectKey = buildShipmentLabelObjectKey({
            accountId: order.accountId,
            orderId: order.id,
            shipmentId: `${primaryShipmentId}-${randomUUID()}`,
            labelFormat: LabelFormat.PDF,
          });
          const stored = await storage.putObject({
            key: objectKey,
            body: labelPdf,
            contentType: resolveLabelContentType(LabelFormat.PDF),
            metadata: {
              accountId: order.accountId,
              orderId: order.id,
              shipmentId: primaryShipmentId,
            },
          });

          const primaryWaybill =
            extractedPackages.find((p) => p.carrierWaybill)?.carrierWaybill ??
            "PENDING";

          try {
            const [inserted] = await db
              .insert(shipments)
              .values({
                accountId: order.accountId,
                orderId: order.id,
                integrationId: wzaIntegration.id,
                idempotencyKey: effectiveIdempotencyKey,
                carrier: resolvedCarrierName,
                externalShipmentId: primaryShipmentId,
                trackingNumber: primaryWaybill,
                trackingUrl: null,
                status: "CREATED",
                labelObjectKey: stored.key,
                labelFormat: LabelFormat.PDF,
                labelSizeBytes: stored.sizeBytes,
                metadata: {
                  source: "ALLEGRO_WZA",
                  wzaIntegrationId: wzaIntegration.id,
                  linkedMarketplaceIntegrationId: linkedMarketplace.id,
                  createdShipmentIds,
                  packages: extractedPackages,
                },
              })
              .returning({ id: shipments.id });

            return {
              shipmentRecordId: inserted?.id ?? primaryShipmentId,
              shipmentId: primaryShipmentId,
              trackingNumber: primaryWaybill,
              trackingUrl: "",
              carrier: resolvedCarrierName,
              labelObjectKey: stored.key,
              labelFormat: LabelFormat.PDF,
              labelSizeBytes: stored.sizeBytes,
              source: "ALLEGRO_WZA",
              createdByOperation: true,
              createdShipmentIds,
            };
          } catch (err: unknown) {
            await storage.deleteObject(stored.key).catch(() => undefined);
            throw err;
          }
        },
      );
    } catch (err: unknown) {
      if (err instanceof AllegroAuthorizationError) {
        throw ApplicationFailure.nonRetryable(
          "Linked Allegro integration lacks 'allegro:api:shipments:read' / 'allegro:api:shipments:write' OAuth scopes. Re-authorize Allegro.",
          "AllegroShipmentScopeError",
        );
      }
      throw err;
    }
  }

  // Priority 3: Direct CourierAdapter fallback (e.g. InPost ShipX)
  const courierIntegration =
    prefetchedCourierIntegration ??
    (input.courierIntegrationId
      ? undefined
      : (
          await db
            .select()
            .from(integrations)
            .where(
              and(
                eq(integrations.accountId, order.accountId),
                eq(integrations.provider, fallbackProvider),
                eq(integrations.status, "ACTIVE"),
              ),
            )
        )[0]);

  if (!courierIntegration) {
    throw ApplicationFailure.nonRetryable(
      input.courierIntegrationId
        ? `Active courier integration '${input.courierIntegrationId}' was not found for account '${order.accountId}'.`
        : `Active courier integration for provider '${fallbackProvider}' was not found for account '${order.accountId}'.`,
      "CourierNotFoundError",
    );
  }

  const provider = (
    courierIntegration.provider || fallbackProvider
  ).toUpperCase();
  const decrypted = resolveIntegrationRuntimeCredentials(vault, {
    ...courierIntegration,
    provider,
  });

  const adapter = registry.getCourier(provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Courier adapter '${provider}' is not registered.`,
      "UnsupportedCourierError",
    );
  }

  const courierConfig = isRecord(courierIntegration.config)
    ? courierIntegration.config
    : {};
  const senderAddress = resolveSenderAddress(courierConfig);

  const codResolution = resolveCodAmountDue(order, {
    supportedCurrencies: provider === "INPOST" ? ["PLN"] : undefined,
  });
  if (codResolution.status === "BLOCKED") {
    throw ApplicationFailure.nonRetryable(
      codResolution.reason,
      "InvalidCodAmountError",
    );
  }

  const payload: CreateShipmentPayload = {
    orderId: order.id,
    idempotencyKey: effectiveIdempotencyKey,
    reference: effectiveIdempotencyKey,
    sender: senderAddress,
    receiver: {
      ...order.deliveryAddress,
      pickupPointId: order.pickupPointId || undefined,
    },
    packages: [
      {
        weightKg: input.dimensions.weightKg,
        dimensions: {
          lengthCm: Math.max(1, Math.round(input.dimensions.lengthMm / 10)),
          widthCm: Math.max(1, Math.round(input.dimensions.widthMm / 10)),
          heightCm: Math.max(1, Math.round(input.dimensions.heightMm / 10)),
        },
      },
    ],
    ...(codResolution.status === "RESOLVED"
      ? {
          codAmount: codResolution.amount,
          codCurrency: codResolution.currency,
        }
      : {}),
  };

  const created = await adapter.createShipment(decrypted, payload);

  let labelObjectKey: string | null = null;
  let labelFormat: LabelFormat | null = null;
  let labelSizeBytes: number | null = null;

  if (created.labelBufferBase64 && created.labelBufferBase64.length > 0) {
    const labelBuffer = Buffer.from(created.labelBufferBase64, "base64");
    const objectKey = buildShipmentLabelObjectKey({
      accountId: order.accountId,
      orderId: order.id,
      shipmentId: created.shipmentId,
      labelFormat: created.labelFormat,
    });
    const stored = await storage.putObject({
      key: objectKey,
      body: labelBuffer,
      contentType: resolveLabelContentType(created.labelFormat),
      metadata: {
        accountId: order.accountId,
        orderId: order.id,
        shipmentId: created.shipmentId,
      },
    });
    labelObjectKey = stored.key;
    labelFormat = created.labelFormat;
    labelSizeBytes = stored.sizeBytes;
  }

  let insertedShipmentId: string;
  try {
    const [inserted] = await db
      .insert(shipments)
      .values({
        accountId: order.accountId,
        orderId: order.id,
        integrationId: courierIntegration.id,
        idempotencyKey: effectiveIdempotencyKey,
        carrier: provider,
        externalShipmentId: created.shipmentId,
        trackingNumber: created.trackingNumber,
        trackingUrl: created.trackingUrl ?? null,
        status: "CREATED",
        labelObjectKey,
        labelFormat,
        labelSizeBytes,
      })
      .returning({ id: shipments.id });

    insertedShipmentId = inserted?.id ?? created.shipmentId;
  } catch (err: unknown) {
    if (labelObjectKey) {
      await storage.deleteObject(labelObjectKey).catch(() => undefined);
    }
    throw err;
  }

  return {
    shipmentRecordId: insertedShipmentId,
    shipmentId: created.shipmentId,
    trackingNumber: created.trackingNumber,
    trackingUrl: created.trackingUrl ?? "",
    carrier: provider,
    labelObjectKey,
    labelFormat,
    labelSizeBytes,
    source: "DIRECT_COURIER",
    createdByOperation: true,
    createdShipmentIds: [created.shipmentId],
  };
}

export async function persistShipmentDetails(
  context: ActivityContext,
  input: PersistShipmentDetailsActivityInput,
): Promise<void> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in persistShipmentDetails.",
      "DatabaseUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    throw ApplicationFailure.nonRetryable(
      `Order '${input.orderId}' not found.`,
      "OrderNotFoundError",
    );
  }

  await db.transaction(async (tx) => {
    if (order.status !== "PACKED") {
      await tx
        .update(orders)
        .set({
          status: "PACKED",
          updatedAt: new Date(),
        })
        .where(eq(orders.id, order.id));

      await tx.insert(orderStatusHistory).values({
        orderId: order.id,
        accountId: order.accountId,
        previousStatus: order.status,
        newStatus: "PACKED",
        actorId: "temporal-worker",
        actorType: "WORKFLOW",
        reason: `Shipment ${input.shipment.shipmentId} created via ${input.shipment.carrier}`,
      });
    }

    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
      action: "SHIPMENT_CREATED",
      resource: "order",
      resourceId: order.id,
      changes: {
        shipmentId: input.shipment.shipmentId,
        trackingNumber: input.shipment.trackingNumber,
        carrier: input.shipment.carrier,
        labelObjectKey: input.shipment.labelObjectKey,
        labelFormat: input.shipment.labelFormat,
      },
    });
  });
}

export async function updateMarketplaceFulfillment(
  context: ActivityContext,
  input: UpdateMarketplaceFulfillmentActivityInput,
): Promise<void> {
  const { db, vault, registry } = context;

  if (!db || !vault) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in updateMarketplaceFulfillment.",
      "ContextUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    throw ApplicationFailure.nonRetryable(
      `Order '${input.orderId}' not found.`,
      "OrderNotFoundError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, order.integrationId),
        eq(integrations.accountId, order.accountId),
      ),
    );

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace integration '${order.integrationId}' not found.`,
      "IntegrationNotFoundError",
    );
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace adapter '${integration.provider}' not registered.`,
      "UnsupportedMarketplaceError",
    );
  }

  const shouldAttachTracking =
    input.shipmentSource !== "ALLEGRO_WZA" &&
    input.shipmentSource !== "ALLEGRO_EXISTING";

  await withFreshIntegrationCredentials(db, vault, integration, (decrypted) =>
    adapter.updateOrderStatus(
      decrypted,
      order.externalOrderId,
      OrderStatus.PACKED,
      shouldAttachTracking ? input.trackingNumber : undefined,
      shouldAttachTracking ? input.carrier : undefined,
    ),
  );

  // Label creation + attaching tracking number leaves the order in PACKED state
  // (READY_FOR_SHIPMENT on Allegro). Transition to DISPATCHED and inventory
  // fulfillment happen strictly when the parcel is actually handed to the carrier.
  await db.transaction(async (tx) => {
    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
      action: "MARKETPLACE_TRACKING_ATTACHED",
      resource: "order",
      resourceId: order.id,
      changes: {
        trackingNumber: input.trackingNumber,
        carrier: input.carrier,
        orderStatus: order.status,
      },
    });
  });
}

/**
 * Atomically and idempotently transitions an order to DISPATCHED upon actual
 * carrier handover, executing `fulfillOrderInventoryInTx` exactly once inside
 * the same PostgreSQL transaction (safe against Temporal retries and races).
 */
export async function confirmOrderDispatched(
  context: ActivityContext,
  input: ConfirmOrderDispatchedActivityInput,
): Promise<ConfirmOrderDispatchedResult> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in confirmOrderDispatched.",
      "DatabaseUnavailableError",
    );
  }

  const actorId = input.actorId ?? "temporal-worker";
  const actorType = input.actorType ?? "WORKFLOW";

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .for("update")
      .limit(1);

    if (!order) {
      throw ApplicationFailure.nonRetryable(
        `Order '${input.orderId}' not found.`,
        "OrderNotFoundError",
      );
    }

    if (
      order.status === "CANCELLED" ||
      order.status === "RETURNED" ||
      order.status === "DELIVERED"
    ) {
      throw ApplicationFailure.nonRetryable(
        `Cannot dispatch order '${order.id}' in terminal status '${order.status}'.`,
        "InvalidOrderStatusError",
      );
    }

    const { fulfilledCount } = await fulfillOrderInventoryInTx(tx, {
      accountId: order.accountId,
      orderId: order.id,
      actorId,
      actorType,
    });

    if (order.status === "DISPATCHED") {
      return {
        orderId: order.id,
        transitioned: false,
        fulfilledCount,
      };
    }

    const now = new Date();
    await tx
      .update(orders)
      .set({
        status: "DISPATCHED",
        updatedAt: now,
      })
      .where(eq(orders.id, order.id));

    await tx.insert(orderStatusHistory).values({
      orderId: order.id,
      accountId: order.accountId,
      previousStatus: order.status,
      newStatus: "DISPATCHED",
      actorId,
      actorType,
      reason: input.reason ?? "Parcel handed over to carrier",
    });

    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId,
      actorType: actorType === "USER" ? "USER" : "WORKFLOW",
      action: "ORDER_DISPATCHED",
      resource: "order",
      resourceId: order.id,
      changes: {
        previousStatus: order.status,
        newStatus: "DISPATCHED",
        fulfilledCount,
        reason: input.reason ?? null,
      },
    });

    await tx.insert(outboxEvents).values({
      accountId: order.accountId,
      eventType: "orderStatusChanged",
      aggregateType: "order",
      aggregateId: order.id,
      deduplicationKey: `order-status:${order.id}:${order.status}:DISPATCHED`,
      payload: {
        orderId: order.id,
        accountId: order.accountId,
        previousStatus: order.status,
        newStatus: "DISPATCHED",
        origin: "OPENBASE",
      },
    });

    return {
      orderId: order.id,
      transitioned: true,
      fulfilledCount,
    };
  });
}

export async function cancelCourierShipment(
  context: ActivityContext,
  input: CancelCourierShipmentActivityInput,
): Promise<void> {
  const { db, vault, registry } = context;

  if (!db || !vault) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in cancelCourierShipment.",
      "ContextUnavailableError",
    );
  }

  // Never cancel pre-existing Allegro shipments detected by Priority 1.
  if (
    input.createdByOperation === false ||
    input.source === "ALLEGRO_EXISTING"
  ) {
    return;
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    return;
  }

  if (input.source === "ALLEGRO_WZA") {
    const registeredWza = registry.getCourier(
      CoreIntegrationProvider.ALLEGRO_WZA,
    );
    const wzaAdapter =
      registeredWza instanceof AllegroWzaCourierAdapter
        ? registeredWza
        : new AllegroWzaCourierAdapter();

    let targetShipmentIds: string[] = [
      ...(input.createdShipmentIds ?? []),
    ].filter((id) => id.trim().length > 0);

    if (targetShipmentIds.length === 0 && input.dispatchIdempotencyKey) {
      const cmdRows = await db
        .select({ externalShipmentId: shipmentCommands.externalShipmentId })
        .from(shipmentCommands)
        .where(
          and(
            eq(shipmentCommands.accountId, order.accountId),
            eq(
              shipmentCommands.dispatchIdempotencyKey,
              input.dispatchIdempotencyKey,
            ),
            eq(shipmentCommands.status, "SUCCESS"),
          ),
        );
      targetShipmentIds = cmdRows
        .map((r) => r.externalShipmentId)
        .filter((id): id is string => Boolean(id && id.trim().length > 0));
    }

    if (targetShipmentIds.length === 0 && input.shipmentId) {
      targetShipmentIds = [input.shipmentId];
    }

    let creationTimeMarketplaceId: string | null = null;
    if (targetShipmentIds.length > 0 || input.dispatchIdempotencyKey) {
      const shipmentLookupWhere =
        targetShipmentIds.length > 0
          ? and(
              eq(shipments.accountId, order.accountId),
              inArray(shipments.externalShipmentId, targetShipmentIds),
            )
          : and(
              eq(shipments.accountId, order.accountId),
              eq(shipments.idempotencyKey, input.dispatchIdempotencyKey ?? ""),
            );

      const [storedShipment] = await db
        .select({ metadata: shipments.metadata })
        .from(shipments)
        .where(shipmentLookupWhere)
        .limit(1);

      if (storedShipment && isRecord(storedShipment.metadata)) {
        const metaMarketplaceId =
          storedShipment.metadata["linkedMarketplaceIntegrationId"];
        if (
          typeof metaMarketplaceId === "string" &&
          metaMarketplaceId.trim().length > 0
        ) {
          creationTimeMarketplaceId = metaMarketplaceId.trim();
        }
      }
    }

    const marketplaceIdForCompensation =
      creationTimeMarketplaceId ?? order.integrationId;

    const [linkedMarketplace] = marketplaceIdForCompensation
      ? await db
          .select()
          .from(integrations)
          .where(
            and(
              eq(integrations.id, marketplaceIdForCompensation),
              eq(integrations.accountId, order.accountId),
              eq(integrations.provider, CoreIntegrationProvider.ALLEGRO),
            ),
          )
          .limit(1)
      : [];

    if (targetShipmentIds.length > 0 && !linkedMarketplace) {
      throw ApplicationFailure.nonRetryable(
        `Cannot cancel ALLEGRO_WZA shipment because creation-time marketplace '${marketplaceIdForCompensation}' could not be resolved.`,
        "CompensationMarketplaceNotFoundError",
      );
    }

    if (linkedMarketplace && targetShipmentIds.length > 0) {
      await withFreshIntegrationCredentials(
        db,
        vault,
        linkedMarketplace,
        async (freshAllegroCreds) => {
          for (const targetId of targetShipmentIds) {
            try {
              await wzaAdapter.cancelWzaShipment(freshAllegroCreds, targetId);
            } catch (error) {
              const message =
                error instanceof Error ? error.message : String(error);
              const isAlreadyCancelled =
                message.includes("404") ||
                message.toLowerCase().includes("not found") ||
                message.toLowerCase().includes("already cancelled");
              if (!isAlreadyCancelled) {
                throw error;
              }
            }
          }
        },
      );
    }

    const now = new Date();
    const commandMatchConditions = [
      ...(targetShipmentIds.length > 0
        ? [inArray(shipmentCommands.externalShipmentId, targetShipmentIds)]
        : []),
      ...(input.dispatchIdempotencyKey
        ? [
            eq(
              shipmentCommands.dispatchIdempotencyKey,
              input.dispatchIdempotencyKey,
            ),
          ]
        : []),
    ];

    if (commandMatchConditions.length > 0) {
      await db
        .update(shipmentCommands)
        .set({ status: "CANCELLED", updatedAt: now })
        .where(
          and(
            eq(shipmentCommands.accountId, order.accountId),
            commandMatchConditions.length === 1
              ? commandMatchConditions[0]
              : or(...commandMatchConditions),
          ),
        );
    }

    if (targetShipmentIds.length > 0) {
      await db
        .update(shipments)
        .set({
          status: "CANCELLED",
          cancelledAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(shipments.accountId, order.accountId),
            inArray(shipments.externalShipmentId, targetShipmentIds),
          ),
        );
    }
    return;
  }

  const fallbackProvider = (input.courierProvider || "INPOST").toUpperCase();
  const [courierIntegration] = await db
    .select()
    .from(integrations)
    .where(
      input.courierIntegrationId
        ? and(
            eq(integrations.id, input.courierIntegrationId),
            eq(integrations.accountId, order.accountId),
            eq(integrations.type, "COURIER"),
          )
        : and(
            eq(integrations.accountId, order.accountId),
            eq(integrations.provider, fallbackProvider),
            eq(integrations.type, "COURIER"),
          ),
    );

  if (!courierIntegration) {
    return;
  }

  const provider = (
    courierIntegration.provider || fallbackProvider
  ).toUpperCase();
  const decrypted = resolveIntegrationRuntimeCredentials(vault, {
    ...courierIntegration,
    provider,
  });

  const adapter = registry.getCourier(provider);
  if (!adapter) {
    return;
  }

  try {
    await adapter.cancelShipment(decrypted, input.shipmentId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isAlreadyCancelled =
      message.includes("404") ||
      message.toLowerCase().includes("not found") ||
      message.toLowerCase().includes("already cancelled");

    if (!isAlreadyCancelled) {
      throw error;
    }
  }

  const now = new Date();
  await db
    .update(shipments)
    .set({
      status: "CANCELLED",
      cancelledAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.externalShipmentId, input.shipmentId),
      ),
    );
}

export async function recordCompensationFailure(
  context: ActivityContext,
  input: RecordCompensationFailureActivityInput,
): Promise<void> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in recordCompensationFailure.",
      "DatabaseUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    return;
  }

  const metadata = isRecord(order.metadata) ? order.metadata : {};

  await db.transaction(async (tx) => {
    await tx
      .update(orders)
      .set({
        metadata: {
          ...metadata,
          compensationFailure: {
            shipmentId: input.shipmentId,
            error: input.error,
            occurredAt: input.occurredAt,
          },
        },
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));

    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
      action: "COMPENSATION_FAILED",
      resource: "order",
      resourceId: order.id,
      changes: {
        shipmentId: input.shipmentId,
        error: input.error,
        occurredAt: input.occurredAt,
      },
    });
  });
}

export async function createCourierShipmentActivity(
  input: CreateCourierShipmentActivityInput,
): Promise<CourierShipmentResult> {
  const context = getActivityContext();
  return createCourierShipment(context, input);
}

export async function persistShipmentDetailsActivity(
  input: PersistShipmentDetailsActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return persistShipmentDetails(context, input);
}

export async function updateMarketplaceFulfillmentActivity(
  input: UpdateMarketplaceFulfillmentActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return updateMarketplaceFulfillment(context, input);
}

export async function cancelCourierShipmentActivity(
  input: CancelCourierShipmentActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return cancelCourierShipment(context, input);
}

export async function recordCompensationFailureActivity(
  input: RecordCompensationFailureActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return recordCompensationFailure(context, input);
}

export interface RecordShipmentDispatchFailureActivityInput {
  orderId: string;
  workflowId: string;
  errorMessage: string;
}

function sanitizeDispatchFailureMessage(rawMessage: string): string {
  const firstLine = rawMessage.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!firstLine) {
    return "Shipment label creation failed.";
  }
  return firstLine.slice(0, 500);
}

/**
 * Persists a terminal shipment workflow failure onto the originating outbox event
 * so the packing UI immediately surfaces the carrier/validation error instead of polling indefinitely.
 */
export async function recordShipmentDispatchFailure(
  context: ActivityContext,
  input: RecordShipmentDispatchFailureActivityInput,
): Promise<void> {
  if (!context.db) {
    return;
  }
  const sanitizedError = sanitizeDispatchFailureMessage(input.errorMessage);
  await context.db
    .update(outboxEvents)
    .set({
      status: "FAILED",
      lastError: sanitizedError,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(outboxEvents.deduplicationKey, input.workflowId),
        eq(outboxEvents.eventType, "fulfillOrderWorkflow"),
        eq(outboxEvents.aggregateId, input.orderId),
      ),
    );
}

export async function recordShipmentDispatchFailureActivity(
  input: RecordShipmentDispatchFailureActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return recordShipmentDispatchFailure(context, input);
}

export async function confirmOrderDispatchedActivity(
  input: ConfirmOrderDispatchedActivityInput,
): Promise<ConfirmOrderDispatchedResult> {
  const context = getActivityContext();
  return confirmOrderDispatched(context, input);
}
