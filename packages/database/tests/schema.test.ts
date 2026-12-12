import { describe, it, expect } from "vitest";
import { getTableColumns } from "drizzle-orm";
import {
  accounts,
  apiKeys,
  integrations,
  orders,
  orderItems,
  webhookEvents,
  outboxEvents,
  orderStatusHistory,
  auditLogs,
  inventoryLots,
  inventoryMovements,
  inventoryLotsRelations,
  accountsRelations,
  ordersRelations,
  createDb,
  INTEGRATION_TYPES,
  INTEGRATION_STATUSES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  WEBHOOK_STATUSES,
  OUTBOX_STATUSES,
  AUDIT_ACTOR_TYPES,
} from "../src/index";

describe("OpenBase Database Schema and ORM Config", () => {
  it("exports correctly structured accounts table", () => {
    const columns = getTableColumns(accounts);
    expect(columns.id).toBeDefined();
    expect(columns.name).toBeDefined();
    expect(columns.slug).toBeDefined();
    expect(columns.createdAt).toBeDefined();
    expect(columns.updatedAt).toBeDefined();
    expect(columns.deletedAt).toBeDefined();
  });

  it("exports apiKeys table with hash, prefix, role, scopes, and lifecycle fields", () => {
    const columns = getTableColumns(apiKeys);
    expect(columns.id).toBeDefined();
    expect(columns.accountId).toBeDefined();
    expect(columns.name).toBeDefined();
    expect(columns.keyPrefix).toBeDefined();
    expect(columns.keyHash).toBeDefined();
    expect(columns.role).toBeDefined();
    expect(columns.scopes).toBeDefined();
    expect(columns.createdBy).toBeDefined();
    expect(columns.expiresAt).toBeDefined();
    expect(columns.revokedAt).toBeDefined();
    expect(columns.lastUsedAt).toBeDefined();
    expect(columns.createdAt).toBeDefined();
  });

  it("exports correctly structured integrations table with encryptedCredentials and parentIntegrationId columns", () => {
    const columns = getTableColumns(integrations);
    expect(columns.id).toBeDefined();
    expect(columns.accountId).toBeDefined();
    expect(columns.parentIntegrationId).toBeDefined();
    expect(columns.provider).toBeDefined();
    expect(columns.type).toBeDefined();
    expect(columns.status).toBeDefined();
    expect(columns.encryptedCredentials).toBeDefined();
  });

  it("exports orders and orderItems tables with required financial and foreign key columns", () => {
    const orderCols = getTableColumns(orders);
    expect(orderCols.id).toBeDefined();
    expect(orderCols.accountId).toBeDefined();
    expect(orderCols.integrationId).toBeDefined();
    expect(orderCols.externalOrderId).toBeDefined();
    expect(orderCols.status).toBeDefined();
    expect(orderCols.totalGross).toBeDefined();
    expect(orderCols.deliveryAddress).toBeDefined();

    const itemCols = getTableColumns(orderItems);
    expect(itemCols.id).toBeDefined();
    expect(itemCols.orderId).toBeDefined();
    expect(itemCols.sku).toBeDefined();
    expect(itemCols.quantity).toBeDefined();
    expect(itemCols.unitPriceGross).toBeDefined();
  });

  it("exports webhookEvents table with deduplication metadata", () => {
    const webhookCols = getTableColumns(webhookEvents);
    expect(webhookCols.id).toBeDefined();
    expect(webhookCols.source).toBeDefined();
    expect(webhookCols.integrationId).toBeDefined();
    expect(webhookCols.externalEventId).toBeDefined();
    expect(webhookCols.eventType).toBeDefined();
    expect(webhookCols.status).toBeDefined();
  });

  it("exports outboxEvents table with locking, retry, and lease fields", () => {
    const outboxCols = getTableColumns(outboxEvents);
    expect(outboxCols.id).toBeDefined();
    expect(outboxCols.accountId).toBeDefined();
    expect(outboxCols.eventType).toBeDefined();
    expect(outboxCols.aggregateType).toBeDefined();
    expect(outboxCols.aggregateId).toBeDefined();
    expect(outboxCols.payload).toBeDefined();
    expect(outboxCols.status).toBeDefined();
    expect(outboxCols.retryCount).toBeDefined();
    expect(outboxCols.maxAttempts).toBeDefined();
    expect(outboxCols.deduplicationKey).toBeDefined();
    expect(outboxCols.lockedBy).toBeDefined();
    expect(outboxCols.lockedUntil).toBeDefined();
    expect(outboxCols.nextAttemptAt).toBeDefined();
    expect(outboxCols.lastError).toBeDefined();
    expect(outboxCols.createdAt).toBeDefined();
    expect(outboxCols.updatedAt).toBeDefined();
    expect(outboxCols.processedAt).toBeDefined();
  });

  it("exports orderStatusHistory table for transition auditing", () => {
    const historyCols = getTableColumns(orderStatusHistory);
    expect(historyCols.id).toBeDefined();
    expect(historyCols.orderId).toBeDefined();
    expect(historyCols.accountId).toBeDefined();
    expect(historyCols.previousStatus).toBeDefined();
    expect(historyCols.newStatus).toBeDefined();
    expect(historyCols.actorId).toBeDefined();
    expect(historyCols.actorType).toBeDefined();
    expect(historyCols.createdAt).toBeDefined();
  });

  it("exports auditLogs table with actor and resource tracking", () => {
    const auditCols = getTableColumns(auditLogs);
    expect(auditCols.id).toBeDefined();
    expect(auditCols.accountId).toBeDefined();
    expect(auditCols.actorId).toBeDefined();
    expect(auditCols.action).toBeDefined();
    expect(auditCols.resource).toBeDefined();
  });

  it("exports Drizzle relations definitions", () => {
    expect(accountsRelations).toBeDefined();
    expect(ordersRelations).toBeDefined();
    expect(inventoryLotsRelations).toBeDefined();
  });

  it("exports inventoryLots table and expiresAt on inventoryMovements", () => {
    const lotCols = getTableColumns(inventoryLots);
    expect(lotCols.id).toBeDefined();
    expect(lotCols.accountId).toBeDefined();
    expect(lotCols.variantId).toBeDefined();
    expect(lotCols.sourceMovementId).toBeDefined();
    expect(lotCols.receivedAt).toBeDefined();
    expect(lotCols.expiresAt).toBeDefined();
    expect(lotCols.initialQuantity).toBeDefined();
    expect(lotCols.remainingQuantity).toBeDefined();

    const movCols = getTableColumns(inventoryMovements);
    expect(movCols.expiresAt).toBeDefined();
  });

  it("initializes createDb client function", () => {
    expect(typeof createDb).toBe("function");
  });

  it("exports UPPER_SNAKE_CASE constant arrays representing database enums", () => {
    expect(INTEGRATION_TYPES).toEqual(["MARKETPLACE", "COURIER", "INVOICE"]);
    expect(INTEGRATION_STATUSES).toEqual(["ACTIVE", "INACTIVE", "ERROR"]);
    expect(ORDER_STATUSES).toContain("NEW");
    expect(ORDER_STATUSES).toContain("DISPATCHED");
    expect(PAYMENT_STATUSES).toContain("PAID");
    expect(PAYMENT_STATUSES).toContain("CASH_ON_DELIVERY");
    expect(WEBHOOK_STATUSES).toContain("PENDING");
    expect(OUTBOX_STATUSES).toContain("PENDING");
    expect(AUDIT_ACTOR_TYPES).toContain("USER");
  });
});
