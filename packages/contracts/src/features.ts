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
  offerMaxStock: false,
  purchaseCost: false,
};

function parseBooleanFlag(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

export function parseFeatureFlagsFromEnv(
  env: Record<string, string | undefined>,
): FeatureFlags {
  return {
    offerMaxStock: parseBooleanFlag(env.FEATURE_OFFER_MAX_STOCK),
    purchaseCost: parseBooleanFlag(env.FEATURE_PURCHASE_COST),
  };
}
