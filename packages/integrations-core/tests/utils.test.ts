import { describe, it, expect, vi } from "vitest";
import { Type } from "@sinclair/typebox";
import {
  createSchemaValidator,
  ClientPool,
  isRecord,
  isNonEmptyString,
} from "../src/index.js";

describe("Typebox Schema Validator", () => {
  const UserSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    email: Type.String({ format: "email" }),
    age: Type.Optional(Type.Integer({ minimum: 0 })),
  });

  const validator = createSchemaValidator(UserSchema);

  it("check returns true for valid objects", () => {
    const valid = { id: "usr_123", email: "test@example.com", age: 25 };
    expect(validator.check(valid)).toBe(true);
  });

  it("check returns false for invalid objects", () => {
    const invalid = { id: "", email: "not-an-email" };
    expect(validator.check(invalid)).toBe(false);
  });

  it("parse returns data when valid", () => {
    const valid = { id: "usr_123", email: "test@example.com" };
    const parsed = validator.parse(valid, "TestUser");
    expect(parsed.id).toBe("usr_123");
    expect(parsed.email).toBe("test@example.com");
  });

  it("parse throws descriptive error when invalid", () => {
    const invalid = { id: 123, email: "invalid" };
    expect(() => validator.parse(invalid, "TestUser")).toThrow(
      "Validation failed for TestUser",
    );
  });

  it("assert throws descriptive error when invalid", () => {
    const invalid = null;
    expect(() => validator.assert(invalid, "NullUser")).toThrow(
      "Validation failed for NullUser",
    );
  });
});

describe("ClientPool", () => {
  interface MockClient {
    id: string;
    destroyed: boolean;
    destroy(): void;
  }

  it("reuses client instances for the same key", () => {
    let callCount = 0;
    const pool = new ClientPool<MockClient, { token: string }>({
      create: (creds) => {
        callCount++;
        return {
          id: creds.token,
          destroyed: false,
          destroy() {
            this.destroyed = true;
          },
        };
      },
      getKey: (creds) => creds.token,
    });

    const client1 = pool.get({ token: "token-a" });
    const client2 = pool.get({ token: "token-a" });
    const client3 = pool.get({ token: "token-b" });

    expect(client1).toBe(client2);
    expect(client1).not.toBe(client3);
    expect(callCount).toBe(2);
    expect(pool.size()).toBe(2);

    pool.destroy();
    expect(client1.destroyed).toBe(true);
    expect(client3.destroyed).toBe(true);
    expect(pool.size()).toBe(0);
  });
});

describe("Type Guards", () => {
  it("isRecord identifies records correctly", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord("string")).toBe(false);
  });

  it("isNonEmptyString identifies non-empty strings", () => {
    expect(isNonEmptyString("hello")).toBe(true);
    expect(isNonEmptyString("")).toBe(false);
    expect(isNonEmptyString("   ")).toBe(false);
    expect(isNonEmptyString(123)).toBe(false);
  });
});
