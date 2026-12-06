import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { LabelFormatSchema, TrackingStatusSchema } from "./couriers";
import { AddressSchema } from "./orders";

export const ShipmentPackageTypeSchema = Type.Union([
  Type.Literal("PACKAGE"),
  Type.Literal("DOX"),
  Type.Literal("PALLET"),
  Type.Literal("OTHER"),
]);
export type ShipmentPackageType = Static<typeof ShipmentPackageTypeSchema>;

export const DispatchShipmentPackageSchema = Type.Object(
  {
    type: Type.Optional(ShipmentPackageTypeSchema),
    weight: Type.Number({ minimum: 0.05, maximum: 1000 }),
    width: Type.Optional(Type.Number({ minimum: 1, maximum: 5000 })),
    height: Type.Optional(Type.Number({ minimum: 1, maximum: 5000 })),
    length: Type.Optional(Type.Number({ minimum: 1, maximum: 5000 })),
    textOnLabel: Type.Optional(Type.String({ maxLength: 100 })),
  },
  { additionalProperties: false },
);
export type DispatchShipmentPackage = Static<
  typeof DispatchShipmentPackageSchema
>;

export const DispatchShipmentRequestSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    courierIntegrationId: Type.Optional(Type.String({ format: "uuid" })),
    package: Type.Optional(DispatchShipmentPackageSchema),
    packages: Type.Optional(
      Type.Array(DispatchShipmentPackageSchema, { minItems: 1, maxItems: 10 }),
    ),
  },
  { additionalProperties: false },
);
export type DispatchShipmentRequest = Static<
  typeof DispatchShipmentRequestSchema
>;

export function normalizeDispatchPackages(
  input: Pick<DispatchShipmentRequest, "package" | "packages">,
): readonly DispatchShipmentPackage[] {
  if (input.packages && input.packages.length > 0) {
    return input.packages;
  }
  if (input.package) {
    return [input.package];
  }
  return [];
}

export const DispatchShipmentHeadersSchema = Type.Object(
  {
    "idempotency-key": Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: true },
);
export type DispatchShipmentHeaders = Static<
  typeof DispatchShipmentHeadersSchema
>;

export const DispatchShipmentResponseSchema = Type.Object(
  {
    dispatchId: Type.String({ format: "uuid" }),
    orderId: Type.String({ format: "uuid" }),
    courierIntegrationId: Type.Union([
      Type.String({ format: "uuid" }),
      Type.Null(),
    ]),
    idempotencyKey: Type.String(),
    status: Type.Literal("PENDING"),
  },
  { additionalProperties: false },
);
export type DispatchShipmentResponse = Static<
  typeof DispatchShipmentResponseSchema
>;

export const LabelDispositionSchema = Type.Union([
  Type.Literal("inline"),
  Type.Literal("attachment"),
]);
export type LabelDisposition = Static<typeof LabelDispositionSchema>;

export const ShipmentLabelQuerySchema = Type.Object(
  {
    disposition: Type.Optional(LabelDispositionSchema),
  },
  { additionalProperties: false },
);
export type ShipmentLabelQuery = Static<typeof ShipmentLabelQuerySchema>;

export const BatchShipmentLabelsRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 50,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export type BatchShipmentLabelsRequest = Static<
  typeof BatchShipmentLabelsRequestSchema
>;

export const BatchShipmentLabelsQuerySchema = Type.Object(
  {
    disposition: Type.Optional(LabelDispositionSchema),
  },
  { additionalProperties: false },
);
export type BatchShipmentLabelsQuery = Static<
  typeof BatchShipmentLabelsQuerySchema
>;

export const OrderIdParamSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);
export type OrderIdParam = Static<typeof OrderIdParamSchema>;

export const ShipmentTrackingResponseSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    shipmentId: Type.String(),
    carrier: Type.String(),
    tracking: TrackingStatusSchema,
  },
  { additionalProperties: false },
);
export type ShipmentTrackingResponse = Static<
  typeof ShipmentTrackingResponseSchema
>;

export const DispatchIdParamSchema = Type.Object(
  {
    dispatchId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);
export type DispatchIdParam = Static<typeof DispatchIdParamSchema>;

export const ShipmentDispatchStatusEnum = Type.Union([
  Type.Literal("PENDING"),
  Type.Literal("PROCESSING"),
  Type.Literal("PROCESSED"),
  Type.Literal("FAILED"),
]);

export const CreatedShipmentSummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    externalShipmentId: Type.String(),
    carrier: Type.String(),
    trackingNumber: Type.String(),
    trackingUrl: Type.Union([Type.String(), Type.Null()]),
    status: Type.String(),
    labelFormat: Type.Union([LabelFormatSchema, Type.Null()]),
    labelSizeBytes: Type.Union([Type.Integer(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type CreatedShipmentSummary = Static<
  typeof CreatedShipmentSummarySchema
>;

export const ShipmentDispatchStatusResponseSchema = Type.Object(
  {
    dispatchId: Type.String({ format: "uuid" }),
    orderId: Type.String({ format: "uuid" }),
    status: ShipmentDispatchStatusEnum,
    retryCount: Type.Integer(),
    lastError: Type.Union([Type.String(), Type.Null()]),
    processedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    createdAt: Type.String({ format: "date-time" }),
    shipment: Type.Union([CreatedShipmentSummarySchema, Type.Null()]),
  },
  { additionalProperties: false },
);
export type ShipmentDispatchStatusResponse = Static<
  typeof ShipmentDispatchStatusResponseSchema
>;

export type DispatchPackageField =
  "weight" | "width" | "height" | "length" | "root";

export interface DispatchPackageValidationIssue {
  readonly field: DispatchPackageField;
  readonly message: string;
}

export type DispatchPackageValidationResult =
  | { readonly valid: true; readonly value: DispatchShipmentPackage }
  | {
      readonly valid: false;
      readonly errors: readonly DispatchPackageValidationIssue[];
    };

function toDispatchPackageField(path: string): DispatchPackageField {
  switch (path) {
    case "/weight":
      return "weight";
    case "/width":
      return "width";
    case "/height":
      return "height";
    case "/length":
      return "length";
    default:
      return "root";
  }
}

export function validateDispatchShipmentPackage(
  candidate: DispatchShipmentPackage,
): DispatchPackageValidationResult {
  if (Value.Check(DispatchShipmentPackageSchema, candidate)) {
    return { valid: true, value: candidate };
  }

  const rawErrors = [...Value.Errors(DispatchShipmentPackageSchema, candidate)];
  const seen = new Set<DispatchPackageField>();
  const errors: DispatchPackageValidationIssue[] = [];

  for (const err of rawErrors) {
    const field = toDispatchPackageField(err.path);
    if (!seen.has(field)) {
      seen.add(field);
      errors.push({ field, message: err.message });
    }
  }

  return { valid: false, errors };
}

export const WzaDeliveryProposalsQuerySchema = Type.Object(
  {
    courierIntegrationId: Type.Optional(Type.String({ format: "uuid" })),
  },
  { additionalProperties: false },
);
export type WzaDeliveryProposalsQuery = Static<
  typeof WzaDeliveryProposalsQuerySchema
>;

export const WzaMoneyAmountSchema = Type.Object(
  {
    amount: Type.String(),
    currency: Type.String(),
  },
  { additionalProperties: false },
);
export type WzaMoneyAmount = Static<typeof WzaMoneyAmountSchema>;

export const WzaDeliveryOptionSchema = Type.Object(
  {
    deliveryMethodId: Type.Union([Type.String(), Type.Null()]),
    credentialsId: Type.Union([Type.String(), Type.Null()]),
    name: Type.Union([Type.String(), Type.Null()]),
    carrierId: Type.Union([Type.String(), Type.Null()]),
    owner: Type.Union([Type.String(), Type.Null()]),
    packageTypes: Type.Array(Type.String()),
    additionalServices: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          name: Type.Union([Type.String(), Type.Null()]),
          description: Type.Union([Type.String(), Type.Null()]),
        },
        { additionalProperties: false },
      ),
    ),
    additionalProperties: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          name: Type.Union([Type.String(), Type.Null()]),
          description: Type.Union([Type.String(), Type.Null()]),
          required: Type.Boolean(),
          options: Type.Array(Type.String()),
        },
        { additionalProperties: false },
      ),
    ),
    cashOnDeliveryLimit: Type.Union([WzaMoneyAmountSchema, Type.Null()]),
    forceRequireIban: Type.Boolean(),
    insuranceLimit: Type.Union([WzaMoneyAmountSchema, Type.Null()]),
  },
  { additionalProperties: false },
);
export type WzaDeliveryOption = Static<typeof WzaDeliveryOptionSchema>;

export const WzaDeliveryProposalsResponseSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    wzaIntegrationId: Type.String({ format: "uuid" }),
    linkedMarketplaceIntegrationId: Type.String({ format: "uuid" }),
    supportsMultiPackage: Type.Boolean(),
    suggestedInput: Type.Object(
      {
        deliveryMethodId: Type.Union([Type.String(), Type.Null()]),
        credentialsId: Type.Union([Type.String(), Type.Null()]),
        cashOnDelivery: Type.Union([WzaMoneyAmountSchema, Type.Null()]),
        insurance: Type.Union([WzaMoneyAmountSchema, Type.Null()]),
        additionalServices: Type.Array(Type.String()),
        additionalProperties: Type.Record(Type.String(), Type.String()),
      },
      { additionalProperties: false },
    ),
    deliveryOptions: Type.Array(WzaDeliveryOptionSchema),
  },
  { additionalProperties: false },
);
export type WzaDeliveryProposalsResponse = Static<
  typeof WzaDeliveryProposalsResponseSchema
>;

export const CancelShipmentResponseSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    cancelledShipmentIds: Type.Array(Type.String()),
    status: Type.Literal("CANCELLED"),
  },
  { additionalProperties: false },
);
export type CancelShipmentResponse = Static<
  typeof CancelShipmentResponseSchema
>;

export const WzaProtocolRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export type WzaProtocolRequest = Static<typeof WzaProtocolRequestSchema>;

export const WzaPickupTimeSchema = Type.Object(
  {
    date: Type.String({ minLength: 1 }),
    minTime: Type.Optional(Type.String()),
    maxTime: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type WzaPickupTime = Static<typeof WzaPickupTimeSchema>;

export const WzaPickupProposalsRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    address: Type.Optional(AddressSchema),
    readyDate: Type.Optional(Type.String({ minLength: 10, maxLength: 10 })),
  },
  { additionalProperties: false },
);
export type WzaPickupProposalsRequest = Static<
  typeof WzaPickupProposalsRequestSchema
>;

export const WzaPickupProposalsResponseSchema = Type.Object(
  {
    pickupTimes: Type.Array(WzaPickupTimeSchema),
    address: AddressSchema,
    carrierId: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type WzaPickupProposalsResponse = Static<
  typeof WzaPickupProposalsResponseSchema
>;

export const WzaCreatePickupRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    address: Type.Optional(AddressSchema),
    pickupTime: WzaPickupTimeSchema,
  },
  { additionalProperties: false },
);
export type WzaCreatePickupRequest = Static<
  typeof WzaCreatePickupRequestSchema
>;

export const WzaCreatePickupResponseSchema = Type.Object(
  {
    commandId: Type.String(),
    pickupId: Type.Union([Type.String(), Type.Null()]),
    status: Type.Union([
      Type.Literal("IN_PROGRESS"),
      Type.Literal("SUCCESS"),
      Type.Literal("ERROR"),
    ]),
    pickupTime: WzaPickupTimeSchema,
    address: AddressSchema,
  },
  { additionalProperties: false },
);
export type WzaCreatePickupResponse = Static<
  typeof WzaCreatePickupResponseSchema
>;
