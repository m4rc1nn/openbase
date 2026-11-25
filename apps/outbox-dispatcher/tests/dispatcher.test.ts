import { describe, it, expect, vi } from "vitest";
import {
  calculateBackoffDelayMs,
  createTemporalDispatchHandler,
  isAlreadyStartedError,
  OutboxDispatcher,
  type ClaimedOutboxEvent,
  type OutboxStore,
} from "../src/dispatcher";

function makeEvent(
  overrides: Partial<ClaimedOutboxEvent> = {},
): ClaimedOutboxEvent {
  return {
    id: "evt-1",
    accountId: "acc-1",
    eventType: "syncOrdersWorkflow",
    aggregateType: "integration",
    aggregateId: "int-1",
    payload: { integrationId: "int-1" },
    retryCount: 0,
    maxAttempts: 5,
    deduplicationKey: "sync:int-1:100",
    ...overrides,
  };
}

describe("OutboxDispatcher", () => {
  it("calculates jittered exponential backoff capped at maxIntervalMs", () => {
    expect(calculateBackoffDelayMs(0, 5000, 300000, () => 0)).toBe(2500);
    expect(calculateBackoffDelayMs(0, 5000, 300000, () => 0.5)).toBe(5000);
    expect(calculateBackoffDelayMs(0, 5000, 300000, () => 1)).toBe(7500);

    expect(calculateBackoffDelayMs(2, 5000, 300000, () => 0.5)).toBe(20000);
    expect(calculateBackoffDelayMs(10, 5000, 300000, () => 0.5)).toBe(300000);
  });

  it("claims events, dispatches them, and marks them PROCESSED on success", async () => {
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
        taskQueue: "openbase-default",
      },
    });

    const processedCount = await dispatcher.runOnce();

    expect(processedCount).toBe(1);
    expect(store.claimEvents).toHaveBeenCalledWith("worker-1", 50, 60000);
    expect(dispatchEvent).toHaveBeenCalledWith(event, expect.any(AbortSignal));
    expect(store.markProcessed).toHaveBeenCalledWith("evt-1");
    expect(store.scheduleRetry).not.toHaveBeenCalled();
    expect(store.markFailed).not.toHaveBeenCalled();
  });

  it("schedules retry with exponential backoff on transient dispatch failure", async () => {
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
        taskQueue: "openbase-default",
      },
    });

    await dispatcher.runOnce();

    expect(store.scheduleRetry).toHaveBeenCalledWith(
      "evt-1",
      2,
      expect.any(Date),
      "Temporal unavailable",
    );
    expect(store.markFailed).not.toHaveBeenCalled();
  });

  it("marks event FAILED when maxAttempts is exhausted", async () => {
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
        taskQueue: "openbase-default",
      },
    });

    await dispatcher.runOnce();

    expect(store.markFailed).toHaveBeenCalledWith("evt-1", 5, "Fatal error");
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
        taskQueue: "openbase-default",
      },
    });

    const count = await dispatcher.runOnce();
    expect(count).toBe(8);
    expect(maxObserved).toBeLessThanOrEqual(3);
    expect(store.markProcessed).toHaveBeenCalledTimes(8);
  });

  it("reconciles WorkflowExecutionAlreadyStarted errors as idempotent success", async () => {
    const alreadyErr = new Error("Workflow execution already started");
    alreadyErr.name = "WorkflowExecutionAlreadyStartedError";

    expect(isAlreadyStartedError(alreadyErr)).toBe(true);

    const mockTemporalClient = {
      workflow: {
        start: vi.fn().mockRejectedValue(alreadyErr),
      },
    } as unknown as Parameters<typeof createTemporalDispatchHandler>[0];

    const handler = createTemporalDispatchHandler(
      mockTemporalClient,
      "openbase-default",
    );

    await expect(
      handler(makeEvent(), new AbortController().signal),
    ).resolves.toBeUndefined();
  });
});
