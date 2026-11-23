import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { fileURLToPath } from "node:url";
import { exampleEchoWorkflow } from "../../src/workflows/example.js";
import * as activities from "../../src/activities/index.js";

describe("exampleEchoWorkflow", () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  }, 30000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  it("executes echo workflow successfully with deterministic output", async () => {
    const { client, nativeConnection } = testEnv;

    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-echo-queue",
      workflowsPath,
      activities,
    });

    await worker.runUntil(async () => {
      const result = await client.workflow.execute(exampleEchoWorkflow, {
        workflowId: "test-echo-workflow-id-1",
        taskQueue: "test-echo-queue",
        args: [{ message: "Hello OpenBase" }],
      });

      expect(result.echo).toBe("Echo: Hello OpenBase");
      expect(typeof result.processedAt).toBe("string");
    });
  }, 30000);
});
