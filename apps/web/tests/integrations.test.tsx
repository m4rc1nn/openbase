import {
  IntegrationStatus,
  IntegrationType,
  type Integration,
} from "@openbase/contracts";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntegrationsManager } from "@/features/integrations/integrations-manager";
import { queryKeys } from "@/lib/query-keys";
import { createTestWrapper } from "./test-utils";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  usePathname: () => "/integrations",
  useSearchParams: () => new URLSearchParams(),
}));

const INT_ALLEGRO_ID = "01900000-0000-7000-8000-000000000301";
const INT_INPOST_ID = "01900000-0000-7000-8000-000000000302";
const INT_CUSTOM_ID = "01900000-0000-7000-8000-000000000303";
const ACCOUNT_ID = "01900000-0000-7000-8000-000000000010";

function makeIntegration(overrides: Partial<Integration> = {}): Integration {
  return {
    id: INT_ALLEGRO_ID,
    accountId: ACCOUNT_ID,
    name: "Main Allegro",
    type: IntegrationType.MARKETPLACE,
    provider: "ALLEGRO",
    status: IntegrationStatus.ACTIVE,
    config: { sandbox: false },
    lastSyncAt: "2026-11-26T10:15:00.000Z",
    createdAt: "2026-11-20T09:00:00.000Z",
    updatedAt: "2026-11-26T10:15:00.000Z",
    ...overrides,
  };
}

function problemResponse(
  status: number,
  title: string,
  detail: string,
): Response {
  return new Response(
    JSON.stringify({
      type: `urn:problem-type:${status}`,
      title,
      status,
      detail,
      correlationId: `corr-${status}`,
    }),
    {
      status,
      headers: { "content-type": "application/problem+json" },
    },
  );
}

async function selectOption(
  comboboxName: RegExp,
  optionName: RegExp,
): Promise<void> {
  fireEvent.click(screen.getByRole("combobox", { name: comboboxName }));
  const option = await screen.findByRole("option", { name: optionName });
  fireEvent.pointerDown(option);
  fireEvent.mouseDown(option);
  fireEvent.click(option);
}

describe("IntegrationsManager", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders list statuses, permission-denied 403, and generic error states", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      problemResponse(
        403,
        "Forbidden",
        "Missing required scope(s): integrations:read.",
      ),
    );

    const { unmount } = render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(
      await screen.findByText(/insufficient permissions to view integrations/i),
    ).toBeDefined();
    expect(screen.getByText(/corr-403/i)).toBeDefined();
    const addBtn = screen.getByRole("button", {
      name: /add integration/i,
    }) as HTMLButtonElement;
    expect(addBtn.disabled).toBe(true);
    unmount();

    // Generic 500 error with retry recovery
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        problemResponse(
          500,
          "Internal Server Error",
          "Vault connectivity failed.",
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              makeIntegration(),
              makeIntegration({
                id: INT_INPOST_ID,
                name: "InPost ShipX",
                type: IntegrationType.COURIER,
                provider: "INPOST",
                status: IntegrationStatus.ERROR,
                lastSyncAt: null,
              }),
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(
      await screen.findByText(/unable to load integrations/i),
    ).toBeDefined();
    expect(screen.getByText(/vault connectivity failed/i)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /^retry$/i }));

    expect(await screen.findByText("Main Allegro")).toBeDefined();
    expect(screen.getByText("InPost ShipX")).toBeDefined();
    expect(screen.getByText("ALLEGRO")).toBeDefined();
    expect(screen.getByText("INPOST")).toBeDefined();
    expect(screen.getByText("Never")).toBeDefined();
    const listCalls = fetchSpy.mock.calls.filter((call) =>
      String(call[0]).endsWith("/v1/integrations"),
    );
    expect(listCalls).toHaveLength(2);
  });

  it("validates ALLEGRO, INPOST, and CUSTOM provider forms on create", async () => {
    const createBodies: Array<Record<string, unknown>> = [];
    const items: Integration[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/integrations") && method === "GET") {
        return new Response(JSON.stringify({ data: items }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.endsWith("/v1/integrations") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        createBodies.push(body);
        const created = makeIntegration({
          id:
            body["provider"] === "CUSTOM_ERP" ? INT_CUSTOM_ID : INT_ALLEGRO_ID,
          name: String(body["name"]),
          provider: String(body["provider"]),
          type: IntegrationType.MARKETPLACE,
        });
        items.push(created);
        return new Response(JSON.stringify(created), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    // Empty state CTA opens create dialog
    const emptyAddBtn = await screen.findByRole("button", {
      name: /add integration/i,
    });
    fireEvent.click(emptyAddBtn);

    // Submitting empty ALLEGRO form validates required name + accessToken
    fireEvent.click(
      screen.getByRole("button", { name: /create integration/i }),
    );
    expect(await screen.findAllByText(/this field is required/i)).toHaveLength(
      2,
    );
    expect(createBodies).toHaveLength(0);

    // Switch provider to CUSTOM and verify JSON validation
    await selectOption(/provider/i, /custom provider/i);

    const customProviderInput = await screen.findByLabelText(
      /custom provider identifier/i,
    );
    const customCredentialsInput = screen.getByLabelText(/credentials json/i);

    fireEvent.change(screen.getByLabelText(/integration name/i), {
      target: { value: "ERP Bridge" },
    });
    fireEvent.change(customProviderInput, {
      target: { value: "custom_erp" },
    });

    // Invalid JSON syntax
    fireEvent.change(customCredentialsInput, {
      target: { value: "{bad json" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /create integration/i }),
    );
    expect(await screen.findByText(/enter valid json syntax/i)).toBeDefined();

    // Non-object JSON ([1, 2])
    fireEvent.change(customCredentialsInput, { target: { value: "[1, 2]" } });
    fireEvent.click(
      screen.getByRole("button", { name: /create integration/i }),
    );
    expect(
      await screen.findByText(/json value must be a plain key-value object/i),
    ).toBeDefined();

    // Empty JSON object ({})
    fireEvent.change(customCredentialsInput, { target: { value: "{}" } });
    fireEvent.click(
      screen.getByRole("button", { name: /create integration/i }),
    );
    expect(
      await screen.findByText(
        /credentials json object must include at least one property/i,
      ),
    ).toBeDefined();

    // Valid custom JSON succeeds
    fireEvent.change(customCredentialsInput, {
      target: { value: '{"apiKey": "erp-secret-123"}' },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /create integration/i }),
    );

    await waitFor(() => {
      expect(createBodies).toHaveLength(1);
    });
    expect(createBodies[0]).toEqual({
      name: "ERP Bridge",
      type: IntegrationType.MARKETPLACE,
      provider: "CUSTOM_ERP",
      credentials: { apiKey: "erp-secret-123" },
      config: {},
    });

    // Open create again for INPOST guided fields
    const addIntegrationButtons = screen.getAllByRole("button", {
      name: /add integration/i,
    });
    const headerAddBtn = addIntegrationButtons[0];
    if (!headerAddBtn) {
      throw new Error("Expected Add integration button.");
    }
    fireEvent.click(headerAddBtn);
    await selectOption(/provider/i, /inpost/i);

    fireEvent.change(await screen.findByLabelText(/integration name/i), {
      target: { value: "InPost Warehouse" },
    });
    fireEvent.change(await screen.findByLabelText(/organization id/i), {
      target: { value: "org-9988" },
    });
    fireEvent.change(screen.getByLabelText(/api token/i), {
      target: { value: "inpost-token-abc" },
    });
    fireEvent.change(screen.getByLabelText(/webhook secret/i), {
      target: { value: "wh-sec-1" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /create integration/i }),
    );

    await waitFor(() => {
      expect(createBodies).toHaveLength(2);
    });
    expect(createBodies[1]).toEqual({
      name: "InPost Warehouse",
      type: IntegrationType.COURIER,
      provider: "INPOST",
      credentials: {
        organizationId: "org-9988",
        token: "inpost-token-abc",
        webhookSecret: "wh-sec-1",
      },
      config: { sandbox: false },
    });
  });

  it("preserves existing encrypted credentials on blank edit and supports explicit rotation", async () => {
    const patchBodies: Array<Record<string, unknown>> = [];
    let current = makeIntegration({
      id: INT_ALLEGRO_ID,
      name: "Main Allegro",
      config: { sandbox: false, shopCode: "PL-1" },
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/integrations") && method === "GET") {
        return new Response(JSON.stringify({ data: [current] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (
        url.endsWith(`/v1/integrations/${INT_ALLEGRO_ID}`) &&
        method === "PATCH"
      ) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        patchBodies.push(body);
        current = {
          ...current,
          name: String(body["name"] ?? current.name),
          config: (body["config"] as Record<string, unknown>) ?? current.config,
        };
        return new Response(JSON.stringify(current), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    const editBtn = await screen.findByRole("button", {
      name: /edit main allegro/i,
    });
    fireEvent.click(editBtn);

    // Edit name and sandbox without enabling credential rotation
    fireEvent.change(screen.getByLabelText(/integration name/i), {
      target: { value: "Main Allegro Renamed" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /use provider sandbox environment/i,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(patchBodies).toHaveLength(1);
    });
    const firstPatch = patchBodies[0];
    if (!firstPatch) {
      throw new Error("Expected first PATCH payload.");
    }
    expect(firstPatch).toEqual({
      name: "Main Allegro Renamed",
      status: IntegrationStatus.ACTIVE,
      config: { sandbox: true, shopCode: "PL-1" },
    });
    expect("credentials" in firstPatch).toBe(false);

    // Re-open edit and test explicit credential rotation
    const editRenamedBtn = await screen.findByRole("button", {
      name: /edit main allegro renamed/i,
    });
    fireEvent.click(editRenamedBtn);

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /rotate stored encrypted credentials/i,
      }),
    );
    // Stored secrets are never pre-populated
    const accessTokenInput = screen.getByLabelText(
      /access token/i,
    ) as HTMLInputElement;
    expect(accessTokenInput.value).toBe("");

    // Attempting save with rotation toggled ON and blank fields fails validation
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    expect(await screen.findAllByText(/this field is required/i)).toHaveLength(
      1,
    );

    fireEvent.change(accessTokenInput, {
      target: { value: "new-allegro-access-token" },
    });
    fireEvent.change(screen.getByLabelText(/api base url override/i), {
      target: { value: "https://api.allegro.pl.allegrosandbox.pl" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(patchBodies).toHaveLength(2);
    });
    expect(patchBodies[1]?.["credentials"]).toEqual({
      accessToken: "new-allegro-access-token",
      baseUrl: "https://api.allegro.pl.allegrosandbox.pl",
    });
  });

  it("confirms deactivation, preserves UI on error, and invalidates integration + order queries on success", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    let deleteAttempts = 0;
    let status = IntegrationStatus.ACTIVE;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/integrations") && method === "GET") {
        return new Response(
          JSON.stringify({ data: [makeIntegration({ status })] }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (
        url.endsWith(`/v1/integrations/${INT_ALLEGRO_ID}`) &&
        method === "DELETE"
      ) {
        deleteAttempts += 1;
        if (deleteAttempts === 1) {
          return problemResponse(
            500,
            "Internal Server Error",
            "Temporal outbox insert failed.",
          );
        }
        status = IntegrationStatus.INACTIVE;
        return new Response(null, { status: 204 });
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en", queryClient }),
    });

    const overflowBtn = await screen.findByRole("button", {
      name: /operations for main allegro/i,
    });
    fireEvent.click(overflowBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: /^deactivate$/i }));

    expect(
      await screen.findByText(/scheduled temporal synchronization workflows/i),
    ).toBeDefined();
    expect(
      screen.getByText(/finish gracefully without abrupt cancellation/i),
    ).toBeDefined();

    // Cancel receives initial focus
    const cancelBtn = screen.getByRole("button", { name: /^cancel$/i });
    await waitFor(() => {
      expect(document.activeElement).toBe(cancelBtn);
    });

    // First delete attempt returns 500 -> error shown in dialog, list state stays intact
    fireEvent.click(
      screen.getByRole("button", { name: /deactivate integration/i }),
    );
    expect(
      await screen.findByText(/temporal outbox insert failed/i),
    ).toBeDefined();
    expect(screen.getByText("Main Allegro")).toBeDefined();

    // Retry deactivate succeeds and invalidates integrations + orders
    fireEvent.click(
      screen.getByRole("button", { name: /deactivate integration/i }),
    );

    await waitFor(() => {
      expect(deleteAttempts).toBe(2);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.integrations.all(),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.orders.all(),
    });

    // Inactive integration is hidden by default until "Show inactive" is toggled
    await waitFor(() => {
      expect(screen.queryByText("Main Allegro")).toBeNull();
    });
    const showInactiveBtn = screen.getByRole("button", {
      name: /show inactive \(1\)/i,
    });
    fireEvent.click(showInactiveBtn);
    expect(await screen.findByText("Main Allegro")).toBeDefined();
  });

  it("queues order synchronization for active marketplace integrations", async () => {
    const syncCalls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/integrations") && method === "GET") {
        return new Response(
          JSON.stringify({
            data: [
              makeIntegration(),
              makeIntegration({
                id: INT_INPOST_ID,
                name: "InPost ShipX",
                type: IntegrationType.COURIER,
                provider: "INPOST",
              }),
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (
        url.endsWith(`/v1/integrations/${INT_ALLEGRO_ID}/sync`) &&
        method === "GET"
      ) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (
        url.endsWith(`/v1/integrations/${INT_ALLEGRO_ID}/sync`) &&
        method === "POST"
      ) {
        syncCalls.push(INT_ALLEGRO_ID);
        return new Response(
          JSON.stringify({
            id: "01900000-0000-7000-8000-000000000999",
            accountId: "01900000-0000-7000-8000-000000000001",
            integrationId: INT_ALLEGRO_ID,
            outboxEventId: "01900000-0000-7000-8000-000000000998",
            workflowId: "sync-orders:01900000-0000-7000-8000-000000000999",
            triggerSource: "MANUAL",
            status: "PENDING",
            fetchedCount: 0,
            persistedCount: 0,
            pagesProcessed: 0,
            lastProcessedCursor: null,
            startedAt: null,
            completedAt: null,
            errorCode: null,
            errorMessage: null,
            createdAt: "2026-12-04T20:00:00.000Z",
            updatedAt: "2026-12-04T20:00:00.000Z",
          }),
          { status: 202, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    const syncBtn = await screen.findByRole("button", {
      name: /sync orders for main allegro/i,
    });
    expect(
      screen.queryByRole("button", { name: /sync orders for inpost shipx/i }),
    ).toBeNull();

    fireEvent.click(syncBtn);

    expect(
      await screen.findByText(
        /order synchronization queued for “main allegro”/i,
      ),
    ).toBeDefined();
    expect(syncCalls).toEqual([INT_ALLEGRO_ID]);
  });

  it("shows visible inline validation error for invalid baseUrl override", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    fireEvent.click(
      await screen.findByRole("button", { name: /add integration/i }),
    );
    fireEvent.change(screen.getByLabelText(/integration name/i), {
      target: { value: "Main Allegro" },
    });
    fireEvent.change(screen.getByLabelText(/access token/i), {
      target: { value: "allegro-token" },
    });
    const baseUrlInput = screen.getByLabelText(/api base url override/i);
    fireEvent.change(baseUrlInput, {
      target: { value: "not-a-valid-url" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /create integration/i }),
    );

    const urlError = await screen.findByText(
      /enter a valid http or https url/i,
    );
    expect(urlError).toBeDefined();
    expect(baseUrlInput.getAttribute("aria-invalid")).toBe("true");
    expect(baseUrlInput.getAttribute("aria-describedby")).toBe(
      "integration-base-url-error",
    );
  });

  it("surfaces background sync failure and completion from durable order sync run polling", async () => {
    const syncRunIdFail = "01900000-0000-7000-8000-000000000991";
    const syncRunIdSuccess = "01900000-0000-7000-8000-000000000992";
    let syncAttempt = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/integrations") && method === "GET") {
        return new Response(JSON.stringify({ data: [makeIntegration()] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (
        url.endsWith(`/v1/integrations/${INT_ALLEGRO_ID}/sync`) &&
        method === "GET"
      ) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (
        url.endsWith(`/v1/integrations/${INT_ALLEGRO_ID}/sync`) &&
        method === "POST"
      ) {
        syncAttempt += 1;
        const runId = syncAttempt === 1 ? syncRunIdFail : syncRunIdSuccess;
        return new Response(
          JSON.stringify({
            id: runId,
            accountId: "01900000-0000-7000-8000-000000000001",
            integrationId: INT_ALLEGRO_ID,
            outboxEventId: "01900000-0000-7000-8000-000000000990",
            workflowId: `sync-orders:${runId}`,
            triggerSource: "MANUAL",
            status: "PENDING",
            fetchedCount: 0,
            persistedCount: 0,
            pagesProcessed: 0,
            lastProcessedCursor: null,
            startedAt: null,
            completedAt: null,
            errorCode: null,
            errorMessage: null,
            createdAt: "2026-12-04T20:00:00.000Z",
            updatedAt: "2026-12-04T20:00:00.000Z",
          }),
          { status: 202, headers: { "content-type": "application/json" } },
        );
      }

      if (
        url.endsWith(
          `/v1/integrations/${INT_ALLEGRO_ID}/sync/${syncRunIdFail}`,
        ) &&
        method === "GET"
      ) {
        return new Response(
          JSON.stringify({
            id: syncRunIdFail,
            accountId: "01900000-0000-7000-8000-000000000001",
            integrationId: INT_ALLEGRO_ID,
            outboxEventId: "01900000-0000-7000-8000-000000000990",
            workflowId: `sync-orders:${syncRunIdFail}`,
            triggerSource: "MANUAL",
            status: "FAILED",
            fetchedCount: 0,
            persistedCount: 0,
            pagesProcessed: 0,
            lastProcessedCursor: null,
            startedAt: "2026-12-04T20:00:01.000Z",
            completedAt: "2026-12-04T20:00:02.000Z",
            errorCode: "AllegroAuthenticationError",
            errorMessage: "Allegro OAuth token expired (401).",
            createdAt: "2026-12-04T20:00:00.000Z",
            updatedAt: "2026-12-04T20:00:02.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (
        url.endsWith(
          `/v1/integrations/${INT_ALLEGRO_ID}/sync/${syncRunIdSuccess}`,
        ) &&
        method === "GET"
      ) {
        return new Response(
          JSON.stringify({
            id: syncRunIdSuccess,
            accountId: "01900000-0000-7000-8000-000000000001",
            integrationId: INT_ALLEGRO_ID,
            outboxEventId: "01900000-0000-7000-8000-000000000990",
            workflowId: `sync-orders:${syncRunIdSuccess}`,
            triggerSource: "MANUAL",
            status: "COMPLETED",
            fetchedCount: 15,
            persistedCount: 15,
            pagesProcessed: 1,
            lastProcessedCursor: null,
            startedAt: "2026-12-04T20:01:00.000Z",
            completedAt: "2026-12-04T20:01:02.000Z",
            errorCode: null,
            errorMessage: null,
            createdAt: "2026-12-04T20:01:00.000Z",
            updatedAt: "2026-12-04T20:01:02.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    const syncBtn = await screen.findByRole("button", {
      name: /sync orders for main allegro/i,
    });

    // First sync transitions to FAILED -> alert displays errorCode and errorMessage
    fireEvent.click(syncBtn);
    expect(
      await screen.findByText(/allegro oauth token expired \(401\)/i),
    ).toBeDefined();
    expect(screen.queryByText(/order synchronization queued/i)).toBeNull();

    // Second sync transitions to COMPLETED -> completed notice + counters appear
    fireEvent.click(syncBtn);
    expect(
      await screen.findByText(
        /order synchronization completed for “main allegro”/i,
      ),
    ).toBeDefined();
    expect(screen.getByText(/fetched: 15/i)).toBeDefined();
  });

  it("wires InPost sender address error descriptions and Polish ICU integration count", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            makeIntegration(),
            makeIntegration({
              id: INT_INPOST_ID,
              name: "InPost ShipX",
              type: IntegrationType.COURIER,
              provider: "INPOST",
            }),
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "pl" }),
    });

    expect(await screen.findByText("2 podłączone integracje")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /dodaj integrację/i }));
    await selectOption(/dostawca/i, /inpost/i);

    fireEvent.change(await screen.findByLabelText(/ulica/i), {
      target: { value: "Prosta" },
    });
    const senderNameInput = screen.getByLabelText(/nazwa nadawcy/i);
    fireEvent.blur(senderNameInput);

    expect(senderNameInput.getAttribute("aria-invalid")).toBe("true");
    expect(senderNameInput.getAttribute("aria-describedby")).toBe(
      "integration-sender-name-error",
    );
  });

  it("displays parent marketplace linkage badge and warns about cascade deactivation of dependent couriers", async () => {
    const WZA_ID = "01900000-0000-7000-8000-000000000309";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            makeIntegration({
              id: INT_ALLEGRO_ID,
              name: "Allegro Konto A",
            }),
            makeIntegration({
              id: WZA_ID,
              name: "WzA Konto A",
              type: IntegrationType.COURIER,
              provider: "ALLEGRO_WZA",
              parentIntegrationId: INT_ALLEGRO_ID,
              config: { linkedMarketplaceIntegrationId: INT_ALLEGRO_ID },
            }),
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    render(<IntegrationsManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(await screen.findByText("Linked to: Allegro Konto A")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", {
        name: /operations for allegro konto a/i,
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /^deactivate$/i }));

    expect(
      await screen.findByText(
        /1 dependent courier integration will also be deactivated/i,
      ),
    ).toBeDefined();
    expect(
      screen.getByText(/will not automatically reactivate dependent couriers/i),
    ).toBeDefined();
  });
});
