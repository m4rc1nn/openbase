import { describe, expect, it } from "vitest";
import {
  buildMultiPackagePayloads,
  createDefaultPackageDraft,
  MAX_DISPATCH_PACKAGES,
} from "../src/features/packing/packing-state";

describe("Multi-package packing state", () => {
  it("caps packages at 10 and maps type and textOnLabel", () => {
    const drafts = Array.from({ length: 12 }, (_, idx) => ({
      ...createDefaultPackageDraft(`pkg-${idx}`),
      type: idx === 0 ? ("DOX" as const) : ("PACKAGE" as const),
      weight: "2,5",
      width: "30",
      height: "20",
      length: "40",
      textOnLabel: idx === 0 ? "  Dokumenty  " : "",
    }));

    const built = buildMultiPackagePayloads(drafts);
    expect(built).toHaveLength(MAX_DISPATCH_PACKAGES);
    expect(built[0]).toEqual({
      type: "DOX",
      weight: 2.5,
      width: 300,
      height: 200,
      length: 400,
      textOnLabel: "Dokumenty",
    });
    expect(built[1]?.textOnLabel).toBeUndefined();
  });
});
