import { describe, expect, it } from "vitest";
import { Value } from "@sinclair/typebox/value";
import {
  DEFAULT_FEATURE_FLAGS,
  parseFeatureFlagsFromEnv,
  UpdateProductListingRequestSchema,
} from "../src/index";

describe("Feature flags parsing", () => {
  it("defaults both flags to false", () => {
    expect(DEFAULT_FEATURE_FLAGS).toEqual({
      offerMaxStock: false,
      purchaseCost: false,
    });
    expect(parseFeatureFlagsFromEnv({})).toEqual({
      offerMaxStock: false,
      purchaseCost: false,
    });
  });

  it("enables flags only for true or 1 (case-insensitive, trimmed)", () => {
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
        FEATURE_PURCHASE_COST: "yes",
      }),
    ).toEqual({
      offerMaxStock: false,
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
