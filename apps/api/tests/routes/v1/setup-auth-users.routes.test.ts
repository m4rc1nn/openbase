import { describe, it, expect, vi } from "vitest";
import { buildApp } from "../../../src/app";
import { loadEnv } from "../../../src/config/env";
import {
  ConflictError,
  GoneError,
  UnauthorizedError,
} from "../../../src/lib/errors/domain-errors";
import { hashOpaqueToken } from "@openbase/security";
import { ROLE_SCOPE_PRESETS } from "@openbase/authorization";
import type { SessionRecord } from "../../../src/plugins/auth";
import type { SetupService } from "../../../src/services/setup.service";
import type { AuthService } from "../../../src/services/auth.service";
import type { UsersService } from "../../../src/services/users.service";

const ACCOUNT_ID = "01900000-0000-7000-8000-000000000001";
const ADMIN_ID = "01900000-0000-7000-8000-000000000010";
const MANAGER_ID = "01900000-0000-7000-8000-000000000020";
const ADMIN_SESSION_TOKEN = "ob_ses_admin_token_1234567890";
const MANAGER_SESSION_TOKEN = "ob_ses_manager_token_1234567890";
const TEMP_PW_SESSION_TOKEN = "ob_ses_temp_pw_token_1234567890";
const DISABLED_SESSION_TOKEN = "ob_ses_disabled_token_1234567890";

function createSessionsMap(): Map<string, SessionRecord> {
  const future = new Date(Date.now() + 3_600_000);
  const absFuture = new Date(Date.now() + 86_400_000);
  return new Map<string, SessionRecord>([
    [
      hashOpaqueToken(ADMIN_SESSION_TOKEN),
      {
        sessionId: "01900000-0000-7000-8000-000000000101",
        userId: ADMIN_ID,
        accountId: ACCOUNT_ID,
        role: "admin",
        status: "ACTIVE",
        mustChangePassword: false,
        deletedAt: null,
        expiresAt: future,
        absoluteExpiresAt: absFuture,
        revokedAt: null,
        lastSeenAt: new Date(),
      },
    ],
    [
      hashOpaqueToken(MANAGER_SESSION_TOKEN),
      {
        sessionId: "01900000-0000-7000-8000-000000000102",
        userId: MANAGER_ID,
        accountId: ACCOUNT_ID,
        role: "manager",
        status: "ACTIVE",
        mustChangePassword: false,
        deletedAt: null,
        expiresAt: future,
        absoluteExpiresAt: absFuture,
        revokedAt: null,
        lastSeenAt: new Date(),
      },
    ],
    [
      hashOpaqueToken(TEMP_PW_SESSION_TOKEN),
      {
        sessionId: "01900000-0000-7000-8000-000000000103",
        userId: MANAGER_ID,
        accountId: ACCOUNT_ID,
        role: "manager",
        status: "ACTIVE",
        mustChangePassword: true,
        deletedAt: null,
        expiresAt: future,
        absoluteExpiresAt: absFuture,
        revokedAt: null,
        lastSeenAt: new Date(),
      },
    ],
    [
      hashOpaqueToken(DISABLED_SESSION_TOKEN),
      {
        sessionId: "01900000-0000-7000-8000-000000000104",
        userId: MANAGER_ID,
        accountId: ACCOUNT_ID,
        role: "manager",
        status: "DISABLED",
        mustChangePassword: false,
        deletedAt: null,
        expiresAt: future,
        absoluteExpiresAt: absFuture,
        revokedAt: null,
        lastSeenAt: new Date(),
      },
    ],
  ]);
}

describe("Setup, Auth, and Users /api/v1 routes", () => {
  it("completes first-run setup once with email+password, rejects short/extra fields, and returns 410 afterwards", async () => {
    let initialized = false;
    const setupService: SetupService = {
      getStatus: vi.fn(async () => ({ initialized })),
      completeSetup: vi.fn(async (input) => {
        if (initialized) {
          throw new GoneError(
            "Initial admin setup has already been completed.",
          );
        }
        initialized = true;
        return {
          user: {
            id: ADMIN_ID,
            accountId: ACCOUNT_ID,
            email: input.email.toLowerCase(),
            name: null,
            role: "admin",
            status: "ACTIVE",
            scopes: [...ROLE_SCOPE_PRESETS.admin],
            mustChangePassword: false,
            lastLoginAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
          sessionToken: ADMIN_SESSION_TOKEN,
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        };
      }),
    };

    const app = await buildApp({
      env: loadEnv({ NODE_ENV: "test" }),
      services: { setup: setupService },
    });

    const beforeStatus = await app.inject({
      method: "GET",
      url: "/api/v1/setup/status",
    });
    expect(beforeStatus.statusCode).toBe(200);
    expect(beforeStatus.json()).toEqual({ initialized: false });

    const shortPw = await app.inject({
      method: "POST",
      url: "/api/v1/setup/complete",
      payload: { email: "admin@openbase.test", password: "short" },
    });
    expect(shortPw.statusCode).toBe(400);

    const extraProp = await app.inject({
      method: "POST",
      url: "/api/v1/setup/complete",
      payload: {
        email: "admin@openbase.test",
        password: "strong-password-1234",
        role: "admin",
      },
    });
    expect(extraProp.statusCode).toBe(400);

    const firstComplete = await app.inject({
      method: "POST",
      url: "/api/v1/setup/complete",
      payload: {
        email: "admin@openbase.test",
        password: "strong-password-1234",
      },
    });
    expect(firstComplete.statusCode).toBe(201);
    expect(firstComplete.json().user.role).toBe("admin");
    expect(firstComplete.json().sessionToken).toBe(ADMIN_SESSION_TOKEN);

    const secondComplete = await app.inject({
      method: "POST",
      url: "/api/v1/setup/complete",
      payload: {
        email: "attacker@evil.test",
        password: "attacker-password-1234",
      },
    });
    expect(secondComplete.statusCode).toBe(410);

    const afterStatus = await app.inject({
      method: "GET",
      url: "/api/v1/setup/status",
    });
    expect(afterStatus.json()).toEqual({ initialized: true });

    await app.close();
  });

  it("authenticates opaque sessions, blocks disabled users, and enforces mustChangePassword on operational endpoints", async () => {
    const sessions = createSessionsMap();
    const authService: AuthService = {
      login: vi.fn(async () => {
        throw new UnauthorizedError("Invalid email or password.");
      }),
      getMe: vi.fn(async (auth) => ({
        id: auth.actorId,
        accountId: auth.accountId,
        email: "manager@openbase.test",
        name: "Store Manager",
        role: auth.role,
        status: "ACTIVE",
        scopes: [...auth.scopes],
        mustChangePassword: true,
        lastLoginAt: null,
        createdAt: new Date().toISOString(),
      })),
      logout: vi.fn(async () => undefined),
      logoutAll: vi.fn(async () => undefined),
      changePassword: vi.fn(async (auth) => ({
        id: auth.actorId,
        accountId: auth.accountId,
        email: "manager@openbase.test",
        name: "Store Manager",
        role: auth.role,
        status: "ACTIVE",
        scopes: [...auth.scopes],
        mustChangePassword: false,
        lastLoginAt: null,
        createdAt: new Date().toISOString(),
      })),
      resetPassword: vi.fn(async () => undefined),
    };

    const app = await buildApp({
      env: loadEnv({ NODE_ENV: "test" }),
      auth: {
        findSessionByTokenHash: async (hash) => sessions.get(hash),
        touchSessionLastSeen: async () => undefined,
      },
      services: { auth: authService },
    });

    // Disabled user's session is immediately rejected
    const disabledRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { "x-openbase-session": DISABLED_SESSION_TOKEN },
    });
    expect(disabledRes.statusCode).toBe(401);

    // User with temporary password CAN access /auth/me and /auth/password...
    const tempMe = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { "x-openbase-session": TEMP_PW_SESSION_TOKEN },
    });
    expect(tempMe.statusCode).toBe(200);

    // ...but is BLOCKED from operational routes like /api/v1/orders
    const tempOrders = await app.inject({
      method: "GET",
      url: "/api/v1/orders",
      headers: { "x-openbase-session": TEMP_PW_SESSION_TOKEN },
    });
    expect(tempOrders.statusCode).toBe(403);
    expect(tempOrders.json().type).toBe(
      "urn:problem-type:password-change-required",
    );

    // Password reset endpoint validates token + password length
    const resetRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: {
        token: "ob_rst_valid_token_with_enough_length",
        newPassword: "new-strong-password-1234",
      },
    });
    expect(resetRes.statusCode).toBe(200);

    await app.close();
  });

  it("enforces admin-only RBAC on /api/v1/users and propagates 409 last-admin conflicts", async () => {
    const sessions = createSessionsMap();
    const usersService: UsersService = {
      listUsers: vi.fn(async () => ({
        data: [
          {
            id: ADMIN_ID,
            accountId: ACCOUNT_ID,
            email: "admin@openbase.test",
            name: null,
            role: "admin",
            status: "ACTIVE",
            mustChangePassword: false,
            hasPassword: true,
            lastLoginAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
      })),
      createUser: vi.fn(async (_auth, input) => ({
        user: {
          id: MANAGER_ID,
          accountId: ACCOUNT_ID,
          email: input.email.toLowerCase(),
          name: input.name ?? null,
          role: input.role,
          status: "ACTIVE",
          mustChangePassword: Boolean(input.temporaryPassword),
          hasPassword: Boolean(input.temporaryPassword),
          lastLoginAt: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        inviteToken: input.temporaryPassword ? null : "ob_rst_invite_123456",
        inviteExpiresAt: input.temporaryPassword
          ? null
          : new Date(Date.now() + 86_400_000).toISOString(),
      })),
      updateUser: vi.fn(async () => {
        throw new ConflictError(
          "Cannot demote or disable the last active administrator.",
        );
      }),
      issuePasswordReset: vi.fn(async () => ({
        resetToken: "ob_rst_reset_123456",
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      })),
    };

    const app = await buildApp({
      env: loadEnv({ NODE_ENV: "test" }),
      auth: {
        findSessionByTokenHash: async (hash) => sessions.get(hash),
        touchSessionLastSeen: async () => undefined,
      },
      services: { users: usersService },
    });

    // Manager is forbidden from listing or creating users
    const managerList = await app.inject({
      method: "GET",
      url: "/api/v1/users",
      headers: { "x-openbase-session": MANAGER_SESSION_TOKEN },
    });
    expect(managerList.statusCode).toBe(403);

    const managerCreate = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-openbase-session": MANAGER_SESSION_TOKEN },
      payload: { email: "new@openbase.test", role: "warehouse_picker" },
    });
    expect(managerCreate.statusCode).toBe(403);

    // Admin can create a manager via invite link
    const adminCreate = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-openbase-session": ADMIN_SESSION_TOKEN },
      payload: {
        email: "manager@openbase.test",
        name: "Ops Manager",
        role: "manager",
      },
    });
    expect(adminCreate.statusCode).toBe(201);
    expect(adminCreate.json().inviteToken).toBe("ob_rst_invite_123456");

    // Admin cannot disable last active admin
    const demoteLastAdmin = await app.inject({
      method: "PATCH",
      url: `/api/v1/users/${ADMIN_ID}`,
      headers: { "x-openbase-session": ADMIN_SESSION_TOKEN },
      payload: { status: "DISABLED" },
    });
    expect(demoteLastAdmin.statusCode).toBe(409);

    // Admin can generate a one-time password reset token
    const issueReset = await app.inject({
      method: "POST",
      url: `/api/v1/users/${MANAGER_ID}/reset-password`,
      headers: { "x-openbase-session": ADMIN_SESSION_TOKEN },
    });
    expect(issueReset.statusCode).toBe(201);
    expect(issueReset.json().resetToken).toBe("ob_rst_reset_123456");

    await app.close();
  });
});
