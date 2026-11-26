import { Type, type Static } from "@sinclair/typebox";

export const HealthCheckStatusSchema = Type.Union([
  Type.Literal("ok"),
  Type.Literal("error"),
  Type.Literal("unconfigured"),
]);
export type HealthCheckStatus = Static<typeof HealthCheckStatusSchema>;

export const HealthCheckDetailSchema = Type.Object(
  {
    status: HealthCheckStatusSchema,
    latencyMs: Type.Optional(Type.Number({ minimum: 0 })),
    error: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type HealthCheckDetail = Static<typeof HealthCheckDetailSchema>;

export const HealthLiveResponseSchema = Type.Object(
  {
    status: Type.Literal("ok"),
    timestamp: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type HealthLiveResponse = Static<typeof HealthLiveResponseSchema>;

export const HealthReadyStatusSchema = Type.Union([
  Type.Literal("ready"),
  Type.Literal("degraded"),
  Type.Literal("unavailable"),
]);
export type HealthReadyStatus = Static<typeof HealthReadyStatusSchema>;

export const HealthReadyResponseSchema = Type.Object(
  {
    status: HealthReadyStatusSchema,
    checks: Type.Object(
      {
        database: HealthCheckDetailSchema,
        temporal: HealthCheckDetailSchema,
      },
      { additionalProperties: false },
    ),
    timestamp: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type HealthReadyResponse = Static<typeof HealthReadyResponseSchema>;
