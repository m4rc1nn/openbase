import { WorkflowExecutionAlreadyStartedError } from "@temporalio/client";
import { describe, it, expect, vi } from "vitest";
import {
  calculateBackoffDelayMs,
  createTemporalDispatchHandler,
  isAlreadyStartedError,
  OutboxDispatcher,
  toClaimedOutboxEvent,
  type ClaimedOutboxEvent,
  type OutboxStore,
} from "../../src/outbox/dispatcher";
import { loadEnv } from "../../src/config/env";

function makeEvent(
  overrides: Partial<
    Extract<ClaimedOutboxEvent, { eventType: "syncOrdersWorkflow" }>
  > = {},
): ClaimedOutboxEvent {
  return {
    id: "evt-1",
    accountId: "acc-1",
    eventType: "syncOrdersWorkflow",
    aggregateType: "integration",
    aggregateId: "int-1",
    payload: { integrationId: "int-1", syncRunId: "run-1" },
    retryCount: 0,
    maxAttempts: 5,
    deduplicationKey: "sync:int-1:100",
    ...overrides,
  };
}

describe("OutboxDispatcher", () => {
  it("validates env constraints so dispatch timeout is strictly shorter than lease duration", () => {
    expect(() =>
      loadEnv({
        NODE_ENV: "test",
        OUTBOX_LEASE_DURATION_MS: 30000,
        OUTBOX_DISPATCH_TIMEOUT_MS: 30000,
      }),
    ).toThrow("OUTBOX_DISPATCH_TIMEOUT_MS must be strictly less");

    expect(() =>
      loadEnv({
        NODE_ENV: "test",
        OUTBOX_BACKOFF_BASE_MS: 10000,
        OUTBOX_BACKOFF_MAX_MS: 5000,
      }),
    ).toThrow("OUTBOX_BACKOFF_BASE_MS must be less than or equal");
  });

  it("validates claimed outbox rows and rejects malformed payloads", () => {
    expect(
      toClaimedOutboxEvent({
        id: "evt-1",
        accountId: null,
        eventType: "syncOrdersWorkflow",
        aggregateType: "integration",
        aggregateId: "int-1",
        payload: ["not-an-object"],
        retryCount: 0,
        maxAttempts: 5,
        deduplicationKey: null,
      }),
    ).toBeUndefined();

    expect(
      toClaimedOutboxEvent({
        id: "evt-2",
        accountId: null,
        eventType: "unregisteredEventType",
        aggregateType: "integration",
        aggregateId: "int-1",
        payload: {},
        retryCount: 0,
        maxAttempts: 5,
        deduplicationKey: null,
      }),
    ).toBeUndefined();

    expect(
      toClaimedOutboxEvent({
        id: "evt-3",
        accountId: "acc-1",
        eventType: "syncOrdersWorkflow",
        aggregateType: "integration",
        aggregateId: "int-1",
        payload: { integrationId: "int-1" },
        retryCount: 0,
        maxAttempts: 5,
        deduplicationKey: null,
      }),
    ).toBeUndefined();
  });

  it("calculates jittered exponential backoff capped at maxIntervalMs", () => {
    expect(calculateBackoffDelayMs(0, 5000, 300000, () => 0)).toBe(2500);
    expect(calculateBackoffDelayMs(0, 5000, 300000, () => 0.5)).toBe(5000);
    expect(calculateBackoffDelayMs(0, 5000, 300000, () => 1)).toBe(7500);

    expect(calculateBackoffDelayMs(2, 5000, 300000, () => 0.5)).toBe(20000);
    expect(calculateBackoffDelayMs(10, 5000, 300000, () => 0.5)).toBe(300000);
  });

  it("claims events, dispatches them, and marks them PROCESSED with worker lease fencing", async () => {
    const event = makeEvent();
    const store: OutboxStore = {
      claimEvents: vi.fn().mockResolvedValue([event]),
      markProcessed: vi.fn().mockResolvedValue(undefined),
      scheduleRetry: vi.fn().mockResolvedValue(undefined),
      markFailed: vi.fn().mockResolvedValue(undefined),
    };

    const dispatchEvent = vi.fn().mockResolvedValue(undefined);
    const dispatcher = new OutboxDispatcher({
      store,
      dispatchEvent,
      config: {
        workerId: "worker-1",
        batchSize: 50,
        concurrency: 10,
        leaseDurationMs: 60000,
        dispatchTimeoutMs: 30000,
        backoffBaseMs: 5000,
        backoffMaxMs: 300000,
        taskQueue: "openbase-main-queue",
      },
    });

    const processedCount = await dispatcher.runOnce();

    expect(processedCount).toBe(1);
    expect(store.claimEvents).toHaveBeenCalledWith("worker-1", 50, 60000);
    expect(dispatchEvent).toHaveBeenCalledWith(event, expect.any(AbortSignal));
    expect(store.markProcessed).toHaveBeenCalledWith("evt-1", "worker-1");
    expect(store.scheduleRetry).not.toHaveBeenCalled();
    expect(store.markFailed).not.toHaveBeenCalled();
  });

  it("schedules retry with exponential backoff and worker fencing on transient failure", async () => {
    const event = makeEvent({ retryCount: 1, maxAttempts: 5 });
    const store: OutboxStore = {
      claimEvents: vi.fn().mockResolvedValue([event]),
      markProcessed: vi.fn().mockResolvedValue(undefined),
      scheduleRetry: vi.fn().mockResolvedValue(undefined),
      markFailed: vi.fn().mockResolvedValue(undefined),
    };

    const dispatchEvent = vi
      .fn()
      .mockRejectedValue(new Error("Temporal unavailable"));
    const dispatcher = new OutboxDispatcher({
      store,
      dispatchEvent,
      randomFn: () => 0.5,
      config: {
        workerId: "worker-1",
        batchSize: 50,
        concurrency: 10,
        leaseDurationMs: 60000,
        dispatchTimeoutMs: 30000,
        backoffBaseMs: 5000,
        backoffMaxMs: 300000,
        taskQueue: "openbase-main-queue",
      },
    });

    await dispatcher.runOnce();

    expect(store.scheduleRetry).toHaveBeenCalledWith(
      "evt-1",
      "worker-1",
      2,
      expect.any(Date),
      "Temporal unavailable",
    );
    expect(store.markFailed).not.toHaveBeenCalled();
  });

  it("marks event FAILED with worker fencing when maxAttempts is exhausted", async () => {
    const event = makeEvent({ retryCount: 4, maxAttempts: 5 });
    const store: OutboxStore = {
      claimEvents: vi.fn().mockResolvedValue([event]),
      markProcessed: vi.fn().mockResolvedValue(undefined),
      scheduleRetry: vi.fn().mockResolvedValue(undefined),
      markFailed: vi.fn().mockResolvedValue(undefined),
    };

    const dispatchEvent = vi.fn().mockRejectedValue(new Error("Fatal error"));
    const dispatcher = new OutboxDispatcher({
      store,
      dispatchEvent,
      config: {
        workerId: "worker-1",
        batchSize: 50,
        concurrency: 10,
        leaseDurationMs: 60000,
        dispatchTimeoutMs: 30000,
        backoffBaseMs: 5000,
        backoffMaxMs: 300000,
        taskQueue: "openbase-main-queue",
      },
    });

    await dispatcher.runOnce();

    expect(store.markFailed).toHaveBeenCalledWith(
      "evt-1",
      "worker-1",
      5,
      "Fatal error",
    );
    expect(store.scheduleRetry).not.toHaveBeenCalled();
  });

  it("enforces bounded concurrency when dispatching batches", async () => {
    const events = Array.from({ length: 8 }, (_, idx) =>
      makeEvent({ id: `evt-${idx}` }),
    );
    const store: OutboxStore = {
      claimEvents: vi.fn().mockResolvedValue(events),
      markProcessed: vi.fn().mockResolvedValue(undefined),
      scheduleRetry: vi.fn().mockResolvedValue(undefined),
      markFailed: vi.fn().mockResolvedValue(undefined),
    };

    let active = 0;
    let maxObserved = 0;
    const dispatchEvent = vi.fn().mockImplementation(async () => {
      active += 1;
      maxObserved = Math.max(maxObserved, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
    });

    const dispatcher = new OutboxDispatcher({
      store,
      dispatchEvent,
      config: {
        workerId: "worker-1",
        batchSize: 50,
        concurrency: 3,
        leaseDurationMs: 60000,
        dispatchTimeoutMs: 30000,
        backoffBaseMs: 5000,
        backoffMaxMs: 300000,
        taskQueue: "openbase-main-queue",
      },
    });

    const count = await dispatcher.runOnce();
    expect(count).toBe(8);
    expect(maxObserved).toBeLessThanOrEqual(3);
    expect(store.markProcessed).toHaveBeenCalledTimes(8);
  });

  it("reconciles WorkflowExecutionAlreadyStarted errors as idempotent success and honors abort signal", async () => {
    const alreadyErr = new WorkflowExecutionAlreadyStartedError(
      "Workflow execution already started",
      "wf-1",
      "syncOrdersWorkflow",
    );

    expect(isAlreadyStartedError(alreadyErr)).toBe(true);

    const mockTemporalClient = {
      workflow: {
        start: vi.fn().mockRejectedValue(alreadyErr),
      },
    } as unknown as Parameters<typeof createTemporalDispatchHandler>[0];

    const handler = createTemporalDispatchHandler(
      mockTemporalClient,
      "openbase-main-queue",
    );

    await expect(
      handler(makeEvent(), new AbortController().signal),
    ).resolves.toBeUndefined();

    const abortedController = new AbortController();
    abortedController.abort();
    await expect(
      handler(makeEvent(), abortedController.signal),
    ).rejects.toThrow("aborted");

    const unknownEvent = {
      ...makeEvent(),
      eventType: "unregisteredEventType",
      payload: {},
    } as unknown as ClaimedOutboxEvent;
    await expect(
      handler(unknownEvent, new AbortController().signal),
    ).rejects.toThrow("Unknown outbox eventType");
  });
});
