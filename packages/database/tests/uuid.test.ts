import { describe, it, expect } from "vitest";
import { generateUuidV7, isUuidV7 } from "../src/uuid";

describe("RFC 9562 UUIDv7 generator", () => {
  it("generates valid RFC 9562 version 7 and variant 10 UUIDs", () => {
    const id = generateUuidV7();
    expect(isUuidV7(id)).toBe(true);
    expect(id.charAt(14)).toBe("7");
    expect(["8", "9", "a", "b"]).toContain(id.charAt(19));
  });

  it("produces strictly monotonically increasing identifiers under burst generation", () => {
    const ids = Array.from({ length: 1000 }, () => generateUuidV7());
    for (let i = 1; i < ids.length; i += 1) {
      const prev = ids[i - 1] ?? "";
      const curr = ids[i] ?? "";
      expect(curr > prev).toBe(true);
    }
  });

  it("rejects non-v7 UUIDs", () => {
    expect(isUuidV7("550e8400-e29b-41d4-a716-446655440000")).toBe(false);
    expect(isUuidV7("not-a-uuid")).toBe(false);
  });
});
