import { describe, it, expect } from "vitest";
import { loadEnv } from "../../src/config/env.js";

describe("Temporal Worker Environment Configuration", () => {
  it("loads default environment values when optional vars are missing", () => {
    const env = loadEnv();
    expect(env.TEMPORAL_ADDRESS).toBeDefined();
    expect(env.TEMPORAL_NAMESPACE).toBe("default");
    expect(env.TEMPORAL_TASK_QUEUE).toBe("openbase-main-queue");
  });
});
