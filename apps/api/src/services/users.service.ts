import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type {
  CreateUserRequest,
  CreateUserResponse,
  IssuePasswordResetResponse,
  ListUsersResponse,
  UpdateUserRequest,
  UserSummary,
} from "@openbase/contracts";
import type { AuthContext } from "@openbase/authorization";
import {
  passwordResetTokens,
  userSessions,
  users,
  type DbClient,
} from "@openbase/database";
import {
  RESET_TOKEN_PREFIX,
  generateOpaqueToken,
  hashPassword,
} from "@openbase/security";
import { ConflictError, NotFoundError } from "../lib/errors/domain-errors";
import {
  normalizeEmail,
  toUserSummary,
  writeSecurityAuditLog,
  type RequestMeta,
} from "./auth-helpers";

const INVITE_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

export interface UsersService {
  listUsers(accountId: string): Promise<ListUsersResponse>;
  createUser(
    auth: AuthContext,
    input: CreateUserRequest,
    meta?: RequestMeta,
  ): Promise<CreateUserResponse>;
  updateUser(
    auth: AuthContext,
    userId: string,
    input: UpdateUserRequest,
    meta?: RequestMeta,
  ): Promise<UserSummary>;
  issuePasswordReset(
    auth: AuthContext,
    userId: string,
    meta?: RequestMeta,
  ): Promise<IssuePasswordResetResponse>;
}

export function createDrizzleUsersService(db: DbClient): UsersService {
  return {
    async listUsers(accountId: string): Promise<ListUsersResponse> {
      const rows = await db
        .select()
        .from(users)
        .where(and(eq(users.accountId, accountId), isNull(users.deletedAt)))
        .orderBy(asc(users.createdAt));

      return {
        data: rows.map(toUserSummary),
      };
    },

    async createUser(
      auth: AuthContext,
      input: CreateUserRequest,
      meta: RequestMeta = {},
    ): Promise<CreateUserResponse> {
      const normalizedEmail = normalizeEmail(input.email);
      const trimmedName =
        typeof input.name === "string" && input.name.trim().length > 0
          ? input.name.trim()
          : null;
      const passwordHash = input.temporaryPassword
        ? await hashPassword(input.temporaryPassword)
        : null;
      const now = new Date();

      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.email, normalizedEmail), isNull(users.deletedAt)))
          .limit(1);

        if (existing) {
          throw new ConflictError("A user with this email already exists.");
        }

        const [created] = await tx
          .insert(users)
          .values({
            accountId: auth.accountId,
            email: normalizedEmail,
            name: trimmedName,
            passwordHash,
            role: input.role,
            status: "ACTIVE",
            mustChangePassword: Boolean(input.temporaryPassword),
          })
          .returning();

        if (!created) {
          throw new Error("Failed to create user account.");
        }

        let inviteToken: string | null = null;
        let inviteExpiresAt: string | null = null;

        if (!passwordHash) {
          const generated = generateOpaqueToken(RESET_TOKEN_PREFIX);
          const expiresAt = new Date(now.getTime() + INVITE_TOKEN_TTL_MS);

          await tx.insert(passwordResetTokens).values({
            userId: created.id,
            accountId: auth.accountId,
            tokenHash: generated.tokenHash,
            purpose: "INVITE",
            createdByUserId: auth.actorType === "user" ? auth.actorId : null,
            expiresAt,
          });

          inviteToken = generated.plaintextToken;
          inviteExpiresAt = expiresAt.toISOString();
        }

        await writeSecurityAuditLog(tx, {
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "user.created",
          resource: "user",
          resourceId: created.id,
          changes: {
            email: normalizedEmail,
            role: input.role,
            onboardingMode: passwordHash ? "temporary_password" : "invite_link",
          },
          ipAddress: meta.ipAddress,
        });

        return {
          user: toUserSummary(created),
          inviteToken,
          inviteExpiresAt,
        };
      });
    },

    async updateUser(
      auth: AuthContext,
      userId: string,
      input: UpdateUserRequest,
      meta: RequestMeta = {},
    ): Promise<UserSummary> {
      const now = new Date();

      return db.transaction(async (tx) => {
        const [target] = await tx
          .select()
          .from(users)
          .where(
            and(
              eq(users.id, userId),
              eq(users.accountId, auth.accountId),
              isNull(users.deletedAt),
            ),
          )
          .for("update")
          .limit(1);

        if (!target) {
          throw new NotFoundError("User not found.");
        }

        const nextRole = input.role ?? target.role;
        const nextStatus = input.status ?? target.status;
        const nextName =
          input.name === undefined
            ? target.name
            : typeof input.name === "string" && input.name.trim().length > 0
              ? input.name.trim()
              : null;

        const removesActiveAdmin =
          target.role === "admin" &&
          target.status === "ACTIVE" &&
          (nextRole !== "admin" || nextStatus !== "ACTIVE");

        if (removesActiveAdmin) {
          const otherAdmins = await tx
            .select({ id: users.id })
            .from(users)
            .where(
              and(
                eq(users.accountId, auth.accountId),
                eq(users.role, "admin"),
                eq(users.status, "ACTIVE"),
                isNull(users.deletedAt),
                ne(users.id, target.id),
              ),
            )
            .for("update");

          if (otherAdmins.length === 0) {
            throw new ConflictError(
              "Cannot demote or disable the last active administrator.",
            );
          }
        }

        const [updated] = await tx
          .update(users)
          .set({
            name: nextName,
            role: nextRole,
            status: nextStatus,
            updatedAt: now,
          })
          .where(eq(users.id, target.id))
          .returning();

        if (nextStatus === "DISABLED" && target.status !== "DISABLED") {
          await tx
            .update(userSessions)
            .set({ revokedAt: now })
            .where(
              and(
                eq(userSessions.userId, target.id),
                isNull(userSessions.revokedAt),
              ),
            );

          await tx
            .update(passwordResetTokens)
            .set({ usedAt: now })
            .where(
              and(
                eq(passwordResetTokens.userId, target.id),
                isNull(passwordResetTokens.usedAt),
              ),
            );
        }

        await writeSecurityAuditLog(tx, {
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action:
            nextStatus === "DISABLED" && target.status !== "DISABLED"
              ? "user.disabled"
              : "user.updated",
          resource: "user",
          resourceId: target.id,
          changes: {
            previousRole: target.role,
            nextRole,
            previousStatus: target.status,
            nextStatus,
          },
          ipAddress: meta.ipAddress,
        });

        return toUserSummary(updated ?? target);
      });
    },

    async issuePasswordReset(
      auth: AuthContext,
      userId: string,
      meta: RequestMeta = {},
    ): Promise<IssuePasswordResetResponse> {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + RESET_TOKEN_TTL_MS);

      return db.transaction(async (tx) => {
        const [target] = await tx
          .select()
          .from(users)
          .where(
            and(
              eq(users.id, userId),
              eq(users.accountId, auth.accountId),
              isNull(users.deletedAt),
            ),
          )
          .for("update")
          .limit(1);

        if (!target) {
          throw new NotFoundError("User not found.");
        }

        if (target.status !== "ACTIVE") {
          throw new ConflictError(
            "Cannot issue a password reset link for a disabled user.",
          );
        }

        await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(passwordResetTokens.userId, target.id),
              isNull(passwordResetTokens.usedAt),
            ),
          );

        const generated = generateOpaqueToken(RESET_TOKEN_PREFIX);
        await tx.insert(passwordResetTokens).values({
          userId: target.id,
          accountId: auth.accountId,
          tokenHash: generated.tokenHash,
          purpose: "RESET",
          createdByUserId: auth.actorType === "user" ? auth.actorId : null,
          expiresAt,
        });

        await writeSecurityAuditLog(tx, {
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "user.reset_token_issued",
          resource: "user",
          resourceId: target.id,
          ipAddress: meta.ipAddress,
        });

        return {
          resetToken: generated.plaintextToken,
          expiresAt: expiresAt.toISOString(),
        };
      });
    },
  };
}
