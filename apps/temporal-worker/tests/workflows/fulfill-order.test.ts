import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { fulfillOrderWorkflow } from "../../src/workflows/fulfill-order";
import { LabelFormat } from "@openbase/contracts";

describe("fulfillOrderWorkflow", () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  }, 30000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  const workflowsPath = fileURLToPath(
    new URL("../../dist/workflows/index.js", import.meta.url),
  );

  const sampleShipment = {
    shipmentId: "inpost-ship-123",
    trackingNumber: "TRACK123",
    trackingUrl: "https://inpost.pl/TRACK123",
    carrier: "INPOST",
    labelFormat: LabelFormat.PDF,
    labelBufferBase64: "base64pdf",
    source: "DIRECT_COURIER" as const,
    createdByOperation: true,
  };

  it("orchestrates full fulfillment pipeline successfully on happy path", async () => {
    const { client, nativeConnection } = testEnv;

    const mockCreateShipment = vi.fn().mockResolvedValue(sampleShipment);
    const mockPersistDetails = vi.fn().mockResolvedValue(undefined);
    const mockUpdateMarketplace = vi.fn().mockResolvedValue(undefined);
    const mockRecordDispatchFailure = vi.fn().mockResolvedValue(undefined);

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-fulfill-happy-queue",
      workflowsPath,
      activities: {
        createCourierShipmentActivity: mockCreateShipment,
        persistShipmentDetailsActivity: mockPersistDetails,
        updateMarketplaceFulfillmentActivity: mockUpdateMarketplace,
        recordShipmentDispatchFailureActivity: mockRecordDispatchFailure,
      },
    });

    await worker.runUntil(async () => {
      const result = await client.workflow.execute(fulfillOrderWorkflow, {
        workflowId: "test-fulfill-wf-happy",
        taskQueue: "test-fulfill-happy-queue",
        args: [
          {
            orderId: "order-123",
            dimensions: {
              lengthMm: 200,
              widthMm: 150,
              heightMm: 100,
              weightKg: 1.0,
            },
          },
        ],
      });

      expect(result.orderId).toBe("order-123");
      expect(result.shipmentId).toBe("inpost-ship-123");
      expect(result.trackingNumber).toBe("TRACK123");
      expect(mockCreateShipment).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "order-123",
          idempotencyKey: "shipment:order-123:0",
        }),
      );
      expect(mockPersistDetails).toHaveBeenCalled();
      expect(mockUpdateMarketplace).toHaveBeenCalled();
    });
  }, 30000);

  it("compensates by cancelling courier shipment when downstream marketplace update fails", async () => {
    const { client, nativeConnection } = testEnv;

    const mockCreateShipment = vi.fn().mockResolvedValue(sampleShipment);
    const mockPersistDetails = vi.fn().mockResolvedValue(undefined);
    const mockUpdateMarketplace = vi
      .fn()
      .mockRejectedValue(new Error("Marketplace API gateway 502 Bad Gateway"));
    const mockCancelShipment = vi.fn().mockResolvedValue(undefined);
    const mockRecordCompensation = vi.fn().mockResolvedValue(undefined);
    const mockRecordDispatchFailure = vi.fn().mockResolvedValue(undefined);

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-fulfill-compensation-queue",
      workflowsPath,
      activities: {
        createCourierShipmentActivity: mockCreateShipment,
        persistShipmentDetailsActivity: mockPersistDetails,
        updateMarketplaceFulfillmentActivity: mockUpdateMarketplace,
        cancelCourierShipmentActivity: mockCancelShipment,
        recordCompensationFailureActivity: mockRecordCompensation,
        recordShipmentDispatchFailureActivity: mockRecordDispatchFailure,
      },
    });

    await worker.runUntil(async () => {
      await expect(
        client.workflow.execute(fulfillOrderWorkflow, {
          workflowId: "test-fulfill-wf-compensate",
          taskQueue: "test-fulfill-compensation-queue",
          args: [
            {
              orderId: "order-123",
              dimensions: {
                lengthMm: 200,
                widthMm: 150,
                heightMm: 100,
                weightKg: 1.0,
              },
            },
          ],
        }),
      ).rejects.toThrow();

      expect(mockCancelShipment).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "order-123",
          shipmentId: "inpost-ship-123",
        }),
      );
      expect(mockRecordCompensation).not.toHaveBeenCalled();
      expect(mockRecordDispatchFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "order-123",
          workflowId: "test-fulfill-wf-compensate",
          errorMessage: expect.stringContaining("Marketplace API gateway"),
        }),
      );
    });
  }, 30000);

  it("escalates and records compensation failure when cancellation fails during compensation", async () => {
    const { client, nativeConnection } = testEnv;

    const mockCreateShipment = vi.fn().mockResolvedValue(sampleShipment);
    const mockPersistDetails = vi.fn().mockResolvedValue(undefined);
    const mockUpdateMarketplace = vi
      .fn()
      .mockRejectedValue(new Error("Marketplace API gateway failure"));
    const mockCancelShipment = vi
      .fn()
      .mockRejectedValue(
        new Error("Courier network timeout during cancellation"),
      );
    const mockRecordCompensation = vi.fn().mockResolvedValue(undefined);
    const mockRecordDispatchFailure = vi.fn().mockResolvedValue(undefined);

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-fulfill-escalate-queue",
      workflowsPath,
      activities: {
        createCourierShipmentActivity: mockCreateShipment,
        persistShipmentDetailsActivity: mockPersistDetails,
        updateMarketplaceFulfillmentActivity: mockUpdateMarketplace,
        cancelCourierShipmentActivity: mockCancelShipment,
        recordCompensationFailureActivity: mockRecordCompensation,
        recordShipmentDispatchFailureActivity: mockRecordDispatchFailure,
      },
    });

    await worker.runUntil(async () => {
      await expect(
        client.workflow.execute(fulfillOrderWorkflow, {
          workflowId: "test-fulfill-wf-escalate",
          taskQueue: "test-fulfill-escalate-queue",
          args: [
            {
              orderId: "order-456",
              dimensions: {
                lengthMm: 200,
                widthMm: 150,
                heightMm: 100,
                weightKg: 1.0,
              },
            },
          ],
        }),
      ).rejects.toThrow();

      expect(mockRecordCompensation).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "order-456",
          shipmentId: "inpost-ship-123",
        }),
      );
      expect(mockRecordDispatchFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "order-456",
          workflowId: "test-fulfill-wf-escalate",
          errorMessage: expect.stringContaining("Marketplace API gateway"),
        }),
      );
    });
  }, 30000);

  it("records dispatch failure when createCourierShipmentActivity fails without invoking cancellation", async () => {
    const { client, nativeConnection } = testEnv;

    const mockCreateShipment = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Allegro getCreateShipmentCommandStatus failed (404 Not Found): Podany punkt nie został odnaleziony",
        ),
      );
    const mockCancelShipment = vi.fn().mockResolvedValue(undefined);
    const mockRecordDispatchFailure = vi.fn().mockResolvedValue(undefined);

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-fulfill-create-fail-queue",
      workflowsPath,
      activities: {
        createCourierShipmentActivity: mockCreateShipment,
        cancelCourierShipmentActivity: mockCancelShipment,
        recordShipmentDispatchFailureActivity: mockRecordDispatchFailure,
      },
    });

    await worker.runUntil(async () => {
      await expect(
        client.workflow.execute(fulfillOrderWorkflow, {
          workflowId: "test-fulfill-wf-create-fail",
          taskQueue: "test-fulfill-create-fail-queue",
          args: [
            {
              orderId: "order-789",
              dimensions: {
                lengthMm: 200,
                widthMm: 150,
                heightMm: 100,
                weightKg: 1.0,
              },
            },
          ],
        }),
      ).rejects.toThrow();

      expect(mockCancelShipment).not.toHaveBeenCalled();
      expect(mockRecordDispatchFailure).toHaveBeenCalledWith({
        orderId: "order-789",
        workflowId: "test-fulfill-wf-create-fail",
        errorMessage: expect.stringContaining(
          "Podany punkt nie został odnaleziony",
        ),
      });
    });
  }, 30000);
});
