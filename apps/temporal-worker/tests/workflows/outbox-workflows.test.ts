import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { fileURLToPath } from "node:url";
import {
  OUTBOX_EVENT_TYPES,
  OrderStatus,
  resolveWorkflowForOutboxEvent,
} from "@openbase/contracts";
import * as workflows from "../../src/workflows/index";
import {
  processWebhookWorkflow,
  deactivateIntegrationWorkflow,
  orderStatusChangedWorkflow,
} from "../../src/workflows/index";

describe("Outbox-backed Temporal Workflows & Central Contract", () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  }, 30000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  it("maps every OutboxEventType in @openbase/contracts to an exported workflow", () => {
    const workflowExports: Record<string, unknown> = { ...workflows };
    for (const eventType of OUTBOX_EVENT_TYPES) {
      const workflowName = resolveWorkflowForOutboxEvent(eventType);
      expect(workflowName).toBeDefined();
      if (workflowName) {
        expect(typeof workflowExports[workflowName]).toBe("function");
      }
    }
  });

  it("processWebhookWorkflow retries transient failures and succeeds without marking FAILED", async () => {
    const { client, nativeConnection } = testEnv;
    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const processMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("HTTP 503 temporary outage"))
      .mockResolvedValueOnce(undefined);
    const markProcessedMock = vi.fn().mockResolvedValue(undefined);
    const markFailedMock = vi.fn().mockResolvedValue(undefined);

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-webhook-retry-queue",
      workflowsPath,
      activities: {
        loadWebhookEventActivity: vi.fn().mockResolvedValue({
          alreadyProcessed: false,
          source: "ALLEGRO",
          integrationId: "int-1",
          eventType: "ORDER_CREATED",
        }),
        processWebhookEventActivity: processMock,
        markWebhookProcessedActivity: markProcessedMock,
        markWebhookFailedActivity: markFailedMock,
      },
    });

    const result = await worker.runUntil(
      client.workflow.execute(processWebhookWorkflow, {
        workflowId: "test-webhook-retry-ok",
        taskQueue: "test-webhook-retry-queue",
        args: [{ webhookEventId: "wh-1" }],
      }),
    );

    expect(result).toEqual({ webhookEventId: "wh-1", status: "PROCESSED" });
    expect(processMock).toHaveBeenCalledTimes(2);
    expect(markProcessedMock).toHaveBeenCalledTimes(1);
    expect(markFailedMock).not.toHaveBeenCalled();
  }, 30000);

  it("processWebhookWorkflow short-circuits when already PROCESSED (duplicate delivery)", async () => {
    const { client, nativeConnection } = testEnv;
    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const processMock = vi.fn();
    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-webhook-dup-queue",
      workflowsPath,
      activities: {
        loadWebhookEventActivity: vi.fn().mockResolvedValue({
          alreadyProcessed: true,
          source: "ALLEGRO",
          integrationId: "int-1",
          eventType: "ORDER_CREATED",
        }),
        processWebhookEventActivity: processMock,
        markWebhookProcessedActivity: vi.fn(),
        markWebhookFailedActivity: vi.fn(),
      },
    });

    const result = await worker.runUntil(
      client.workflow.execute(processWebhookWorkflow, {
        workflowId: "test-webhook-dup",
        taskQueue: "test-webhook-dup-queue",
        args: [{ webhookEventId: "wh-dup" }],
      }),
    );

    expect(result).toEqual({
      webhookEventId: "wh-dup",
      status: "ALREADY_PROCESSED",
    });
    expect(processMock).not.toHaveBeenCalled();
  }, 30000);

  it("deactivateIntegrationWorkflow deletes schedule gracefully even when already absent", async () => {
    const { client, nativeConnection } = testEnv;
    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const auditMock = vi.fn().mockResolvedValue(undefined);
    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-deactivate-queue",
      workflowsPath,
      activities: {
        deleteIntegrationScheduleActivity: vi
          .fn()
          .mockResolvedValue({ scheduleDeleted: false }),
        recordIntegrationDeactivationAuditActivity: auditMock,
      },
    });

    const result = await worker.runUntil(
      client.workflow.execute(deactivateIntegrationWorkflow, {
        workflowId: "test-deactivate-idempotent",
        taskQueue: "test-deactivate-queue",
        args: [
          {
            integrationId: "int-1",
            accountId: "acc-1",
            provider: "ALLEGRO",
            deactivatedAt: "2026-11-26T12:00:00.000Z",
          },
        ],
      }),
    );

    expect(result).toEqual({
      integrationId: "int-1",
      scheduleDeleted: false,
    });
    expect(auditMock).toHaveBeenCalledWith({
      integrationId: "int-1",
      scheduleDeleted: false,
    });
  }, 30000);

  it("orderStatusChangedWorkflow skips propagation for WEBHOOK origin and propagates for OPENBASE origin", async () => {
    const { client, nativeConnection } = testEnv;
    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const propagateMock = vi
      .fn()
      .mockImplementation(async (input: { origin?: string }) => ({
        propagated: input.origin === "OPENBASE",
        reason: input.origin === "OPENBASE" ? "Updated" : "Skipped",
      }));

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-order-status-queue",
      workflowsPath,
      activities: {
        propagateOrderStatusToMarketplaceActivity: propagateMock,
      },
    });

    const { webhookResult, openbaseResult } = await worker.runUntil(
      async () => {
        const first = await client.workflow.execute(
          orderStatusChangedWorkflow,
          {
            workflowId: "test-order-status-webhook",
            taskQueue: "test-order-status-queue",
            args: [
              {
                orderId: "ord-1",
                accountId: "acc-1",
                previousStatus: OrderStatus.NEW,
                newStatus: OrderStatus.PAID,
                origin: "WEBHOOK",
              },
            ],
          },
        );
        const second = await client.workflow.execute(
          orderStatusChangedWorkflow,
          {
            workflowId: "test-order-status-openbase",
            taskQueue: "test-order-status-queue",
            args: [
              {
                orderId: "ord-1",
                accountId: "acc-1",
                previousStatus: OrderStatus.PAID,
                newStatus: OrderStatus.PACKED,
                origin: "OPENBASE",
              },
            ],
          },
        );
        return { webhookResult: first, openbaseResult: second };
      },
    );

    expect(webhookResult.propagated).toBe(false);
    expect(openbaseResult.propagated).toBe(true);
  }, 30000);
});
