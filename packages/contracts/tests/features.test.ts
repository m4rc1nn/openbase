import { describe, expect, it } from "vitest";
import { Value } from "@sinclair/typebox/value";
import {
  DEFAULT_FEATURE_FLAGS,
  parseFeatureFlagsFromEnv,
  UpdateProductListingRequestSchema,
} from "../src/index";

describe("Feature flags parsing", () => {
  it("defaults both flags to true", () => {
    expect(DEFAULT_FEATURE_FLAGS).toEqual({
      offerMaxStock: true,
      purchaseCost: true,
    });
    expect(parseFeatureFlagsFromEnv({})).toEqual({
      offerMaxStock: true,
      purchaseCost: true,
    });
  });

  it("supports explicit opt-out with false or 0 and opt-in with true or 1", () => {
    expect(
      parseFeatureFlagsFromEnv({
        FEATURE_OFFER_MAX_STOCK: " true ",
        FEATURE_PURCHASE_COST: "1",
      }),
    ).toEqual({
      offerMaxStock: true,
      purchaseCost: true,
    });

    expect(
      parseFeatureFlagsFromEnv({
        FEATURE_OFFER_MAX_STOCK: "false",
        FEATURE_PURCHASE_COST: "0",
      }),
    ).toEqual({
      offerMaxStock: false,
      purchaseCost: false,
    });

    expect(
      parseFeatureFlagsFromEnv({
        FEATURE_OFFER_MAX_STOCK: "  ",
        FEATURE_PURCHASE_COST: "yes",
      }),
    ).toEqual({
      offerMaxStock: true,
      purchaseCost: false,
    });
  });
});

describe("UpdateProductListingRequestSchema maxPublishedStock validation", () => {
  it("accepts integer >= 1 or null", () => {
    expect(
      Value.Check(UpdateProductListingRequestSchema, { maxPublishedStock: 1 }),
    ).toBe(true);
    expect(
      Value.Check(UpdateProductListingRequestSchema, {
        maxPublishedStock: 15,
      }),
    ).toBe(true);
    expect(
      Value.Check(UpdateProductListingRequestSchema, {
        maxPublishedStock: null,
      }),
    ).toBe(true);
  });

  it("rejects 0, negative numbers, and non-integers", () => {
    expect(
      Value.Check(UpdateProductListingRequestSchema, { maxPublishedStock: 0 }),
    ).toBe(false);
    expect(
      Value.Check(UpdateProductListingRequestSchema, {
        maxPublishedStock: -5,
      }),
    ).toBe(false);
    expect(
      Value.Check(UpdateProductListingRequestSchema, {
        maxPublishedStock: 2.5,
      }),
    ).toBe(false);
  });
});
