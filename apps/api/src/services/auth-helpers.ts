import type { AuthenticatedUser, UserSummary } from "@openbase/contracts";
import { ROLE_SCOPE_PRESETS, isRole, type Role } from "@openbase/authorization";
import {
  auditLogs,
  userSessions,
  type DbClient,
  type AUDIT_ACTOR_TYPES,
} from "@openbase/database";
import { generateOpaqueToken, SESSION_TOKEN_PREFIX } from "@openbase/security";

export interface UserRowShape {
  id: string;
  accountId: string;
  email: string;
  name: string | null;
  passwordHash: string | null;
  role: string;
  status: "ACTIVE" | "DISABLED";
  mustChangePassword: boolean;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export type DbOrTx = Pick<
  DbClient,
  "select" | "insert" | "update" | "delete" | "execute"
>;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function resolveRole(rawRole: string): Role {
  if (!isRole(rawRole)) {
    throw new Error(`Invalid user role stored in database: ${rawRole}`);
  }
  return rawRole;
}

export function toAuthenticatedUser(row: UserRowShape): AuthenticatedUser {
  const role = resolveRole(row.role);
  return {
    id: row.id,
    accountId: row.accountId,
    email: row.email,
    name: row.name,
    role,
    status: row.status,
    scopes: [...ROLE_SCOPE_PRESETS[role]],
    mustChangePassword: row.mustChangePassword,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toUserSummary(row: UserRowShape): UserSummary {
  const role = resolveRole(row.role);
  return {
    id: row.id,
    accountId: row.accountId,
    email: row.email,
    name: row.name,
    role,
    status: row.status,
    mustChangePassword: row.mustChangePassword,
    hasPassword: Boolean(row.passwordHash),
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function parseCookieValue(
  cookieHeader: string | undefined,
  cookieName: string,
): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }

  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = trimmed.slice(0, eqIndex).trim();
    if (name !== cookieName) continue;
    const value = trimmed.slice(eqIndex + 1).trim();
    if (!value) return undefined;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  return undefined;
}

export async function createSessionRecord(
  db: DbOrTx,
  params: {
    userId: string;
    accountId: string;
    idleTtlMs: number;
    absoluteTtlMs: number;
    meta?: RequestMeta;
    now?: Date;
  },
): Promise<{ sessionId: string; sessionToken: string; expiresAt: Date }> {
  const now = params.now ?? new Date();
  const expiresAt = new Date(now.getTime() + params.idleTtlMs);
  const absoluteExpiresAt = new Date(now.getTime() + params.absoluteTtlMs);
  const { plaintextToken, tokenHash } =
    generateOpaqueToken(SESSION_TOKEN_PREFIX);

  const [inserted] = await db
    .insert(userSessions)
    .values({
      userId: params.userId,
      accountId: params.accountId,
      tokenHash,
      ipAddress: params.meta?.ipAddress ?? null,
      userAgent: params.meta?.userAgent?.slice(0, 512) ?? null,
      expiresAt,
      absoluteExpiresAt,
      lastSeenAt: now,
    })
    .returning({ id: userSessions.id });

  if (!inserted) {
    throw new Error("Failed to persist user session.");
  }

  return {
    sessionId: inserted.id,
    sessionToken: plaintextToken,
    expiresAt,
  };
}

export async function writeSecurityAuditLog(
  db: DbOrTx,
  params: {
    accountId: string;
    actorId: string;
    actorType: (typeof AUDIT_ACTOR_TYPES)[number];
    action: string;
    resource: string;
    resourceId: string;
    changes?: Record<string, unknown>;
    ipAddress?: string;
  },
): Promise<void> {
  await db.insert(auditLogs).values({
    accountId: params.accountId,
    actorId: params.actorId,
    actorType: params.actorType,
    action: params.action,
    resource: params.resource,
    resourceId: params.resourceId,
    changes: params.changes ?? {},
    ipAddress: params.ipAddress ?? null,
  });
}
