import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import type {
  AuthSessionApiResponse,
  AuthenticatedUser,
  ChangePasswordRequest,
  LoginRequest,
  ResetPasswordRequest,
} from "@openbase/contracts";
import type { AuthContext } from "@openbase/authorization";
import {
  passwordResetTokens,
  userSessions,
  users,
  type DbClient,
} from "@openbase/database";
import {
  hashOpaqueToken,
  hashPassword,
  verifyPassword,
} from "@openbase/security";
import {
  BadRequestError,
  NotFoundError,
  TooManyRequestsError,
  UnauthorizedError,
} from "../lib/errors/domain-errors";
import {
  createSessionRecord,
  normalizeEmail,
  toAuthenticatedUser,
  writeSecurityAuditLog,
  type RequestMeta,
} from "./auth-helpers";

const MAX_FAILED_LOGIN_ATTEMPTS = 10;
const ACCOUNT_LOCKOUT_MS = 15 * 60 * 1000;

export interface AuthServiceOptions {
  readonly sessionIdleTtlMs: number;
  readonly sessionAbsoluteTtlMs: number;
}

export interface AuthService {
  login(
    input: LoginRequest,
    meta?: RequestMeta,
  ): Promise<AuthSessionApiResponse>;
  getMe(auth: AuthContext): Promise<AuthenticatedUser>;
  logout(
    auth: AuthContext,
    sessionId: string | undefined,
    meta?: RequestMeta,
  ): Promise<void>;
  logoutAll(auth: AuthContext, meta?: RequestMeta): Promise<void>;
  changePassword(
    auth: AuthContext,
    currentSessionId: string | undefined,
    input: ChangePasswordRequest,
    meta?: RequestMeta,
  ): Promise<AuthenticatedUser>;
  resetPassword(input: ResetPasswordRequest, meta?: RequestMeta): Promise<void>;
}

export function createDrizzleAuthService(
  db: DbClient,
  options: AuthServiceOptions,
): AuthService {
  return {
    async login(
      input: LoginRequest,
      meta: RequestMeta = {},
    ): Promise<AuthSessionApiResponse> {
      const normalizedEmail = normalizeEmail(input.email);
      const now = new Date();

      const [user] = await db
        .select()
        .from(users)
        .where(and(eq(users.email, normalizedEmail), isNull(users.deletedAt)))
        .limit(1);

      if (user?.lockedUntil && user.lockedUntil > now) {
        await writeSecurityAuditLog(db, {
          accountId: user.accountId,
          actorId: user.id,
          actorType: "USER",
          action: "auth.login.locked",
          resource: "user",
          resourceId: user.id,
          ipAddress: meta.ipAddress,
        });
        throw new TooManyRequestsError(
          "Too many failed login attempts. Please try again later.",
        );
      }

      const passwordMatches = await verifyPassword(
        input.password,
        user?.passwordHash,
      );

      if (!user || user.status !== "ACTIVE" || !passwordMatches) {
        if (user) {
          const lockedUntilTarget = new Date(
            now.getTime() + ACCOUNT_LOCKOUT_MS,
          );

          await db.transaction(async (tx) => {
            const [updatedUser] = await tx
              .update(users)
              .set({
                failedLoginAttempts: sql`${users.failedLoginAttempts} + 1`,
                lockedUntil: sql`CASE WHEN ${users.failedLoginAttempts} + 1 >= ${MAX_FAILED_LOGIN_ATTEMPTS} THEN ${lockedUntilTarget} ELSE ${users.lockedUntil} END`,
                updatedAt: now,
              })
              .where(eq(users.id, user.id))
              .returning({
                failedLoginAttempts: users.failedLoginAttempts,
                lockedUntil: users.lockedUntil,
              });

            await writeSecurityAuditLog(tx, {
              accountId: user.accountId,
              actorId: user.id,
              actorType: "USER",
              action: "auth.login.failed",
              resource: "user",
              resourceId: user.id,
              changes: {
                attempts:
                  updatedUser?.failedLoginAttempts ??
                  user.failedLoginAttempts + 1,
                locked: Boolean(updatedUser?.lockedUntil),
              },
              ipAddress: meta.ipAddress,
            });
          });
        }

        throw new UnauthorizedError("Invalid email or password.");
      }

      return db.transaction(async (tx) => {
        const [updatedUser] = await tx
          .update(users)
          .set({
            failedLoginAttempts: 0,
            lockedUntil: null,
            lastLoginAt: now,
            updatedAt: now,
          })
          .where(eq(users.id, user.id))
          .returning();

        const effectiveUser = updatedUser ?? user;

        const session = await createSessionRecord(tx, {
          userId: effectiveUser.id,
          accountId: effectiveUser.accountId,
          idleTtlMs: options.sessionIdleTtlMs,
          absoluteTtlMs: options.sessionAbsoluteTtlMs,
          meta,
          now,
        });

        await writeSecurityAuditLog(tx, {
          accountId: effectiveUser.accountId,
          actorId: effectiveUser.id,
          actorType: "USER",
          action: "auth.login.succeeded",
          resource: "user_session",
          resourceId: session.sessionId,
          ipAddress: meta.ipAddress,
        });

        return {
          user: toAuthenticatedUser(effectiveUser),
          sessionToken: session.sessionToken,
          expiresAt: session.expiresAt.toISOString(),
        };
      });
    },

    async getMe(auth: AuthContext): Promise<AuthenticatedUser> {
      const [user] = await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, auth.actorId),
            eq(users.accountId, auth.accountId),
            isNull(users.deletedAt),
          ),
        )
        .limit(1);

      if (!user || user.status !== "ACTIVE") {
        throw new UnauthorizedError("User account is not active.");
      }

      return toAuthenticatedUser(user);
    },

    async logout(
      auth: AuthContext,
      sessionId: string | undefined,
      meta: RequestMeta = {},
    ): Promise<void> {
      if (!sessionId) {
        return;
      }

      const now = new Date();
      await db.transaction(async (tx) => {
        await tx
          .update(userSessions)
          .set({ revokedAt: now })
          .where(
            and(
              eq(userSessions.id, sessionId),
              eq(userSessions.userId, auth.actorId),
              isNull(userSessions.revokedAt),
            ),
          );

        await writeSecurityAuditLog(tx, {
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: "USER",
          action: "auth.logout",
          resource: "user_session",
          resourceId: sessionId,
          ipAddress: meta.ipAddress,
        });
      });
    },

    async logoutAll(auth: AuthContext, meta: RequestMeta = {}): Promise<void> {
      const now = new Date();
      await db.transaction(async (tx) => {
        await tx
          .update(userSessions)
          .set({ revokedAt: now })
          .where(
            and(
              eq(userSessions.userId, auth.actorId),
              eq(userSessions.accountId, auth.accountId),
              isNull(userSessions.revokedAt),
            ),
          );

        await writeSecurityAuditLog(tx, {
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: "USER",
          action: "auth.sessions.revoked",
          resource: "user",
          resourceId: auth.actorId,
          ipAddress: meta.ipAddress,
        });
      });
    },

    async changePassword(
      auth: AuthContext,
      currentSessionId: string | undefined,
      input: ChangePasswordRequest,
      meta: RequestMeta = {},
    ): Promise<AuthenticatedUser> {
      const [user] = await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, auth.actorId),
            eq(users.accountId, auth.accountId),
            isNull(users.deletedAt),
          ),
        )
        .limit(1);

      if (!user || user.status !== "ACTIVE") {
        throw new NotFoundError("User account not found.");
      }

      const validCurrent = await verifyPassword(
        input.currentPassword,
        user.passwordHash,
      );
      if (!validCurrent) {
        throw new UnauthorizedError("Current password is incorrect.");
      }

      const nextHash = await hashPassword(input.newPassword);
      const now = new Date();

      return db.transaction(async (tx) => {
        const [updated] = await tx
          .update(users)
          .set({
            passwordHash: nextHash,
            mustChangePassword: false,
            failedLoginAttempts: 0,
            lockedUntil: null,
            updatedAt: now,
          })
          .where(eq(users.id, user.id))
          .returning();

        const revokeFilter = currentSessionId
          ? and(
              eq(userSessions.userId, user.id),
              isNull(userSessions.revokedAt),
              ne(userSessions.id, currentSessionId),
            )
          : and(
              eq(userSessions.userId, user.id),
              isNull(userSessions.revokedAt),
            );

        await tx
          .update(userSessions)
          .set({ revokedAt: now })
          .where(revokeFilter);

        await writeSecurityAuditLog(tx, {
          accountId: user.accountId,
          actorId: user.id,
          actorType: "USER",
          action: "auth.password.changed",
          resource: "user",
          resourceId: user.id,
          ipAddress: meta.ipAddress,
        });

        return toAuthenticatedUser(updated ?? user);
      });
    },

    async resetPassword(
      input: ResetPasswordRequest,
      meta: RequestMeta = {},
    ): Promise<void> {
      const tokenHash = hashOpaqueToken(input.token.trim());
      const nextHash = await hashPassword(input.newPassword);
      const now = new Date();

      await db.transaction(async (tx) => {
        const [tokenRow] = await tx
          .select({
            id: passwordResetTokens.id,
            userId: passwordResetTokens.userId,
            accountId: passwordResetTokens.accountId,
            purpose: passwordResetTokens.purpose,
            expiresAt: passwordResetTokens.expiresAt,
            usedAt: passwordResetTokens.usedAt,
          })
          .from(passwordResetTokens)
          .where(
            and(
              eq(passwordResetTokens.tokenHash, tokenHash),
              isNull(passwordResetTokens.usedAt),
              gt(passwordResetTokens.expiresAt, now),
            ),
          )
          .for("update")
          .limit(1);

        if (!tokenRow) {
          throw new BadRequestError("Invalid or expired password reset token.");
        }

        const [user] = await tx
          .select()
          .from(users)
          .where(
            and(
              eq(users.id, tokenRow.userId),
              eq(users.accountId, tokenRow.accountId),
              isNull(users.deletedAt),
            ),
          )
          .for("update")
          .limit(1);

        if (!user || user.status !== "ACTIVE") {
          throw new BadRequestError("Invalid or expired password reset token.");
        }

        await tx
          .update(users)
          .set({
            passwordHash: nextHash,
            mustChangePassword: false,
            failedLoginAttempts: 0,
            lockedUntil: null,
            updatedAt: now,
          })
          .where(eq(users.id, user.id));

        await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(passwordResetTokens.userId, user.id),
              isNull(passwordResetTokens.usedAt),
            ),
          );

        await tx
          .update(userSessions)
          .set({ revokedAt: now })
          .where(
            and(
              eq(userSessions.userId, user.id),
              isNull(userSessions.revokedAt),
            ),
          );

        await writeSecurityAuditLog(tx, {
          accountId: user.accountId,
          actorId: user.id,
          actorType: "USER",
          action:
            tokenRow.purpose === "INVITE"
              ? "auth.invite.accepted"
              : "auth.password.reset",
          resource: "user",
          resourceId: user.id,
          ipAddress: meta.ipAddress,
        });
      });
    },
  };
}
