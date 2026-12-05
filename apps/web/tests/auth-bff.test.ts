import { describe, expect, it, vi } from "vitest";
import {
  handleAuthStatus,
  handleLogin,
  handleLogout,
  handleSetupComplete,
} from "@/lib/bff/auth-routes";

const SAMPLE_USER = {
  id: "01900000-0000-7000-8000-000000000010",
  accountId: "01900000-0000-7000-8000-000000000001",
  email: "admin@openbase.test",
  name: null,
  role: "admin",
  status: "ACTIVE",
  scopes: ["orders:read", "users:read", "users:write"],
  mustChangePassword: false,
  lastLoginAt: null,
  createdAt: "2026-12-05T12:00:00.000Z",
};

describe("Web BFF auth routes", () => {
  it("reports initialized=false when first-run setup is pending", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ initialized: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const req = new Request("http://localhost:3000/api/auth/status");
    const res = await handleAuthStatus(req, {
      env: { NODE_ENV: "development" },
      fetchImpl: mockFetch,
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      initialized: false,
      authenticated: false,
      user: null,
    });
  });

  it("sets HttpOnly SameSite=Lax Secure cookie on setup/login and strips raw sessionToken from JSON body", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          user: SAMPLE_USER,
          sessionToken: "ob_ses_secret_never_in_json",
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        }),
        {
          status: 201,
          headers: { "content-type": "application/json" },
        },
      );

    const req = new Request("https://openbase.example.com/api/auth/setup", {
      method: "POST",
      headers: {
        origin: "https://openbase.example.com",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: "admin@openbase.test",
        password: "strong-password-1234",
      }),
    });

    const res = await handleSetupComplete(req, {
      env: {
        NODE_ENV: "production",
        OPENBASE_API_URL: "http://api:4001",
      },
      fetchImpl: mockFetch,
    });

    expect(res.status).toBe(201);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("openbase_session=ob_ses_secret_never_in_json");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Secure");

    const bodyText = await res.text();
    expect(bodyText).not.toContain("ob_ses_secret_never_in_json");
    expect(JSON.parse(bodyText)).toEqual({ user: SAMPLE_USER });
  });

  it("blocks cross-origin login attempts with 403 CSRF problem+json", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const req = new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: "admin@openbase.test",
        password: "strong-password-1234",
      }),
    });

    const res = await handleLogin(req, {
      env: { NODE_ENV: "development" },
      fetchImpl: fetchSpy,
    });

    expect(res.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("clears the session cookie on logout even if upstream call fails", async () => {
    const mockFetch: typeof fetch = async () => {
      throw new TypeError("network down");
    };

    const req = new Request("http://localhost:3000/api/auth/logout", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        cookie: "openbase_session=ob_ses_active",
      },
    });

    const res = await handleLogout(req, {
      env: { NODE_ENV: "development" },
      fetchImpl: mockFetch,
    });

    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("openbase_session=");
    expect(setCookie).toContain("Max-Age=0");
    expect(setCookie).toContain("HttpOnly");
  });
});
