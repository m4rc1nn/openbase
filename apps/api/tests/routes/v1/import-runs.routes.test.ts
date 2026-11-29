import { describe, it, expect, vi } from "vitest";
import { ImportRunStatus, SkuMappingPolicy } from "@openbase/contracts";
import type { ImportRunsService } from "../../../src/services/import-runs.service";
import { createJwtTestContext } from "./test-helpers";

const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";
const INTEGRATION_ID = "550e8400-e29b-41d4-a716-446655440010";
const RUN_ID = "550e8400-e29b-41d4-a716-446655440090";

describe("Integrations /api/v1/integrations/:id/import-offers routes", () => {
  it("enforces inventory:write only when importInitialStock is true and returns 202 + run status", async () => {
    const ctx = await createJwtTestContext();
    const sampleRun = {
      id: RUN_ID,
      accountId: ACCOUNT_ID,
      integrationId: INTEGRATION_ID,
      importInitialStock: true,
      skuMappingPolicy: SkuMappingPolicy.GENERATE_INTERNAL,
      status: ImportRunStatus.PENDING,
      totalOffers: 0,
      processedOffers: 0,
      createdProducts: 0,
      createdVariants: 0,
      linkedListings: 0,
      skippedOffers: 0,
      failedOffers: 0,
      conflictCount: 0,
      lastProcessedOffset: 0,
      conflicts: [],
      errorSummary: null,
      startedAt: null,
      completedAt: null,
      createdAt: "2026-11-28T12:00:00.000Z",
      updatedAt: "2026-11-28T12:00:00.000Z",
    };

    const importRunsService: ImportRunsService = {
      startImportOffers: vi.fn().mockResolvedValue(sampleRun),
      listImportRuns: vi.fn().mockResolvedValue({ data: [sampleRun] }),
      getImportRun: vi.fn().mockResolvedValue(sampleRun),
    };

    const app = await ctx.createApp({ importRuns: importRunsService });

    const catalogOnlyToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["integrations:read", "products:write", "products:read"],
    });

    // importInitialStock: true without inventory:write -> 403 Forbidden
    const forbiddenRes = await app.inject({
      method: "POST",
      url: `/api/v1/integrations/${INTEGRATION_ID}/import-offers`,
      headers: { authorization: `Bearer ${catalogOnlyToken}` },
      payload: { importInitialStock: true },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // importInitialStock: false without inventory:write -> 202 Accepted
    const catalogOnlyRes = await app.inject({
      method: "POST",
      url: `/api/v1/integrations/${INTEGRATION_ID}/import-offers`,
      headers: {
        authorization: `Bearer ${catalogOnlyToken}`,
        "idempotency-key": "imp-1",
      },
      payload: { importInitialStock: false },
    });
    expect(catalogOnlyRes.statusCode).toBe(202);
    expect(catalogOnlyRes.json().id).toBe(RUN_ID);

    const getRes = await app.inject({
      method: "GET",
      url: `/api/v1/integrations/${INTEGRATION_ID}/import-offers/${RUN_ID}`,
      headers: { authorization: `Bearer ${catalogOnlyToken}` },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().status).toBe(ImportRunStatus.PENDING);

    await app.close();
  });
});
