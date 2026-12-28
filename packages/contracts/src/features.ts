import { Type, type Static } from "@sinclair/typebox";

export const FeatureFlagsSchema = Type.Object(
  {
    offerMaxStock: Type.Boolean(),
    purchaseCost: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type FeatureFlags = Static<typeof FeatureFlagsSchema>;

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  offerMaxStock: true,
  purchaseCost: true,
};

function parseBooleanFlag(
  value: string | undefined,
  defaultValue = true,
): boolean {
  if (value === undefined) return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0) return defaultValue;
  if (normalized === "false" || normalized === "0") return false;
  if (normalized === "true" || normalized === "1") return true;
  return defaultValue;
}

export function parseFeatureFlagsFromEnv(
  env: Record<string, string | undefined>,
): FeatureFlags {
  return {
    offerMaxStock: parseBooleanFlag(env.FEATURE_OFFER_MAX_STOCK, true),
    purchaseCost: parseBooleanFlag(env.FEATURE_PURCHASE_COST, true),
  };
}
