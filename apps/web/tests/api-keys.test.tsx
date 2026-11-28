import {
  PROBLEM_TYPES,
  type ApiKeySummary,
  type CreateApiKeyResponse,
} from "@openbase/contracts";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiKeysManager } from "@/features/api-keys/api-keys-manager";
import { queryKeys } from "@/lib/query-keys";
import { createTestWrapper } from "./test-utils";

const ACCOUNT_ID = "01900000-0000-7000-8000-000000000010";
const KEY_ACTIVE_ID = "01900000-0000-7000-8000-000000000401";
const KEY_REVOKED_ID = "01900000-0000-7000-8000-000000000402";
const KEY_EXPIRED_ID = "01900000-0000-7000-8000-000000000403";

function makeKeySummary(overrides: Partial<ApiKeySummary> = {}): ApiKeySummary {
  return {
    id: KEY_ACTIVE_ID,
    accountId: ACCOUNT_ID,
    name: "Packing Terminal #1",
    keyPrefix: "ob_live_pack1",
    role: "warehouse_picker",
    scopes: ["orders:read", "shipments:create"],
    createdBy: "user-1",
    expiresAt: "2030-01-01T00:00:00.000Z",
    revokedAt: null,
    lastUsedAt: "2026-11-25T14:00:00.000Z",
    createdAt: "2026-11-20T09:00:00.000Z",
    ...overrides,
  };
}

function problemResponse(
  status: number,
  title: string,
  detail: string,
  type: string = `urn:problem-type:${status}`,
): Response {
  return new Response(
    JSON.stringify({
      type,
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

describe("ApiKeysManager", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("distinguishes machine-identity 403, permission-denied 403, and generic server errors", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        problemResponse(
          403,
          "Forbidden",
          "Blocked by actor guard.",
          PROBLEM_TYPES.USER_IDENTITY_REQUIRED,
        ),
      )
      .mockResolvedValueOnce(
        problemResponse(
          403,
          "Forbidden",
          "Missing required scope(s): api_keys:read.",
        ),
      )
      .mockResolvedValueOnce(
        problemResponse(
          500,
          "Internal Server Error",
          "Database connection pool exhausted.",
        ),
      );

    // 1. Machine identity 403 -> shows JWT user session notice
    const view1 = render(<ApiKeysManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });
    expect(
      await screen.findByText(/user session required to manage api keys/i),
    ).toBeDefined();
    expect(screen.getByText(/OPENBASE_DEV_API_KEY/i)).toBeDefined();
    view1.unmount();

    // 2. Permission-related 403 -> shows missing scope notice, NOT machine-identity notice
    const view2 = render(<ApiKeysManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });
    expect(
      await screen.findByText(/insufficient permissions for api keys/i),
    ).toBeDefined();
    expect(
      screen.queryByText(/user session required to manage api keys/i),
    ).toBeNull();
    expect(
      screen.getByText(/missing required scope\(s\): api_keys:read/i),
    ).toBeDefined();
    view2.unmount();

    // 3. Unrelated 500 server error -> shows generic error with Retry, NOT machine-identity notice
    render(<ApiKeysManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });
    expect(await screen.findByText(/unable to load api keys/i)).toBeDefined();
    expect(
      screen.queryByText(/user session required to manage api keys/i),
    ).toBeNull();
    expect(
      screen.getByText(/database connection pool exhausted/i),
    ).toBeDefined();
  });

  it("displays active, revoked, and expired API key statuses without plaintext secrets", async () => {
    const keys: ApiKeySummary[] = [
      makeKeySummary({
        id: KEY_ACTIVE_ID,
        name: "Active Integration Key",
        keyPrefix: "ob_live_act1",
        revokedAt: null,
        expiresAt: "2030-01-01T00:00:00.000Z",
      }),
      makeKeySummary({
        id: KEY_REVOKED_ID,
        name: "Compromised Key",
        keyPrefix: "ob_live_rev2",
        revokedAt: "2026-11-24T12:00:00.000Z",
      }),
      makeKeySummary({
        id: KEY_EXPIRED_ID,
        name: "Temporary Migration Key",
        keyPrefix: "ob_live_exp3",
        expiresAt: "2025-01-01T00:00:00.000Z",
      }),
    ];

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ data: keys }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    render(<ApiKeysManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(await screen.findByText("Active Integration Key")).toBeDefined();
    expect(screen.getByText("ob_live_act1")).toBeDefined();
    expect(screen.getByText("ob_live_rev2")).toBeDefined();
    expect(screen.getByText("ob_live_exp3")).toBeDefined();
    expect(screen.getByText("Active")).toBeDefined();
    expect(screen.getByText("Revoked")).toBeDefined();
    expect(screen.getByText("Expired")).toBeDefined();

    const revokeActiveBtn = screen.getByRole("button", {
      name: /revoke active integration key/i,
    }) as HTMLButtonElement;
    const revokeRevokedBtn = screen.getByRole("button", {
      name: /revoke compromised key/i,
    }) as HTMLButtonElement;
    expect(revokeActiveBtn.disabled).toBe(false);
    expect(revokeRevokedBtn.disabled).toBe(true);
  });

  it("validates role/scope combinations, reveals plaintext key once, copies with live feedback, and clears on close", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const postPayloads: Array<Record<string, unknown>> = [];
    const createdSecret = "ob_live_secret_once_9876543210";

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const createdSummary = makeKeySummary({
      id: "01900000-0000-7000-8000-000000000499",
      name: "Scanner Automation",
      keyPrefix: "ob_live_secr",
      role: "warehouse_picker",
      scopes: [
        "orders:read",
        "orders:write",
        "shipments:read",
        "shipments:create",
      ],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/api-keys") && method === "GET") {
        return new Response(
          JSON.stringify({
            data: postPayloads.length > 0 ? [createdSummary] : [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.endsWith("/v1/api-keys") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        postPayloads.push(body);
        const responseBody: CreateApiKeyResponse = {
          apiKey: createdSummary,
          plaintextKey: createdSecret,
        };
        return new Response(JSON.stringify(responseBody), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<ApiKeysManager />, {
      wrapper: createTestWrapper({ locale: "en", queryClient }),
    });

    const createTrigger = await screen.findByRole("button", {
      name: /create api key/i,
    });
    fireEvent.click(createTrigger);

    // Switch role to Warehouse Picker -> preset applies cleanly
    fireEvent.click(screen.getByRole("combobox", { name: /^role$/i }));
    const warehouseOption = await screen.findByRole("option", {
      name: /warehouse picker/i,
    });
    fireEvent.pointerDown(warehouseOption);
    fireEvent.mouseDown(warehouseOption);
    fireEvent.click(warehouseOption);

    const apiKeysWriteCheckbox = screen.getByRole("checkbox", {
      name: "api_keys:write",
    });
    fireEvent.click(apiKeysWriteCheckbox);
    expect(
      await screen.findByText(/does not permit: api_keys:write/i),
    ).toBeDefined();

    // Uncheck invalid scope, enter name, and submit
    fireEvent.click(apiKeysWriteCheckbox);
    fireEvent.change(screen.getByLabelText(/key name/i), {
      target: { value: "Scanner Automation" },
    });
    const submitBtn = screen
      .getAllByRole("button", { name: /create api key/i })
      .find((button) => button.getAttribute("type") === "submit");
    if (!submitBtn) {
      throw new Error("Expected submit button inside CreateApiKeyDialog.");
    }
    fireEvent.click(submitBtn);

    // Plaintext secret is revealed once
    expect(await screen.findByText(createdSecret)).toBeDefined();
    expect(
      screen.getByText(
        /cannot be retrieved again after you close this dialog/i,
      ),
    ).toBeDefined();

    // Never persisted to web storage or query cache
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    const cacheDump = JSON.stringify(queryClient.getQueryCache().getAll());
    expect(cacheDump.includes(createdSecret)).toBe(false);

    // Copy to clipboard updates live status region
    fireEvent.click(
      screen.getByRole("button", { name: /copy api key secret to clipboard/i }),
    );
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith(createdSecret);
    });
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toMatch(/copied/i);
    });

    // Closing dialog clears plaintext secret from DOM
    fireEvent.click(screen.getByRole("button", { name: /^done$/i }));
    await waitFor(() => {
      expect(screen.queryByText(createdSecret)).toBeNull();
    });
  });

  it("focuses Cancel on revoke confirmation and invalidates apiKeys query cache on success", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    let revokedAt: string | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/api-keys") && method === "GET") {
        return new Response(
          JSON.stringify({ data: [makeKeySummary({ revokedAt })] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (
        url.endsWith(`/v1/api-keys/${KEY_ACTIVE_ID}`) &&
        method === "DELETE"
      ) {
        revokedAt = "2026-11-26T23:52:00.000Z";
        return new Response(null, { status: 204 });
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<ApiKeysManager />, {
      wrapper: createTestWrapper({ locale: "en", queryClient }),
    });

    const revokeBtn = await screen.findByRole("button", {
      name: /revoke packing terminal #1/i,
    });
    fireEvent.click(revokeBtn);

    const cancelBtn = await screen.findByRole("button", { name: /^cancel$/i });
    expect(document.activeElement).toBe(cancelBtn);

    fireEvent.click(screen.getByRole("button", { name: /^revoke api key$/i }));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: queryKeys.apiKeys.all(),
      });
    });
    expect(await screen.findByText("Revoked")).toBeDefined();
  });

  it("guards against accidental dismissal before copying secret while allowing intentional close", async () => {
    const createdSecret = "ob_live_uncopied_secret_12345";
    const createdSummary = makeKeySummary({
      id: "01900000-0000-7000-8000-000000000488",
      name: "Guard Test Key",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/api-keys") && method === "GET") {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.endsWith("/v1/api-keys") && method === "POST") {
        return new Response(
          JSON.stringify({
            apiKey: createdSummary,
            plaintextKey: createdSecret,
          } satisfies CreateApiKeyResponse),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<ApiKeysManager />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    fireEvent.click(
      await screen.findByRole("button", { name: /create api key/i }),
    );
    fireEvent.change(screen.getByLabelText(/key name/i), {
      target: { value: "Guard Test Key" },
    });
    const submitBtn = screen
      .getAllByRole("button", { name: /create api key/i })
      .find((button) => button.getAttribute("type") === "submit");
    if (!submitBtn) {
      throw new Error("Expected submit button inside CreateApiKeyDialog.");
    }
    fireEvent.click(submitBtn);

    expect(await screen.findByText(createdSecret)).toBeDefined();

    // Trying to close before copying keeps the secret open and prompts confirmation
    fireEvent.click(screen.getByRole("button", { name: /^done$/i }));
    expect(
      await screen.findByText(/close without copying secret/i),
    ).toBeDefined();
    expect(screen.getByText(createdSecret)).toBeDefined();

    // Choosing Go back returns to the reveal footer without closing
    fireEvent.click(screen.getByRole("button", { name: /go back/i }));
    expect(screen.queryByText(/close without copying secret/i)).toBeNull();
    expect(screen.getByText(createdSecret)).toBeDefined();

    // Triggering close again and confirming intentionally dismisses without copying
    fireEvent.click(screen.getByRole("button", { name: /^done$/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /close without copying/i }),
    );
    await waitFor(() => {
      expect(screen.queryByText(createdSecret)).toBeNull();
    });
  });

  it("renders Polish ICU plurals for API key counts and focuses first scope checkbox on empty scopes", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            makeKeySummary({ id: KEY_ACTIVE_ID }),
            makeKeySummary({ id: KEY_EXPIRED_ID, name: "Key #2" }),
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    render(<ApiKeysManager />, {
      wrapper: createTestWrapper({ locale: "pl" }),
    });

    expect(await screen.findByText("2 klucze API na tym koncie")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /utwórz klucz api/i }));
    fireEvent.change(screen.getByLabelText(/nazwa klucza/i), {
      target: { value: "Keyboard Test Key" },
    });

    // Uncheck all default preset scopes
    const checkboxes = screen.getAllByRole("checkbox");
    for (const checkbox of checkboxes) {
      if (checkbox.getAttribute("aria-checked") === "true") {
        fireEvent.click(checkbox);
      }
    }

    const submitBtn = screen
      .getAllByRole("button", { name: /utwórz klucz api/i })
      .find((button) => button.getAttribute("type") === "submit");
    if (!submitBtn) {
      throw new Error("Expected submit button inside CreateApiKeyDialog.");
    }
    fireEvent.click(submitBtn);

    expect(
      await screen.findByText(/wybierz co najmniej jeden zakres uprawnień/i),
    ).toBeDefined();
    expect(document.activeElement).toBe(checkboxes[0]);
  });
});
