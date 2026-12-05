import { asc, eq, isNull, sql } from "drizzle-orm";
import type {
  AuthSessionApiResponse,
  CompleteSetupRequest,
  SetupStatusResponse,
} from "@openbase/contracts";
import {
  INSTANCE_SETUP_SINGLETON_KEY,
  accounts,
  instanceSetup,
  users,
  type DbClient,
} from "@openbase/database";
import { hashPassword } from "@openbase/security";
import { GoneError } from "../lib/errors/domain-errors";
import { resolveProblemType } from "../lib/errors/problem-details";
import {
  createSessionRecord,
  normalizeEmail,
  toAuthenticatedUser,
  writeSecurityAuditLog,
  type RequestMeta,
} from "./auth-helpers";

const SETUP_ADVISORY_LOCK_KEY = 7921048321;

export interface SetupServiceOptions {
  readonly sessionIdleTtlMs: number;
  readonly sessionAbsoluteTtlMs: number;
}

export interface SetupService {
  getStatus(): Promise<SetupStatusResponse>;
  completeSetup(
    input: CompleteSetupRequest,
    meta?: RequestMeta,
  ): Promise<AuthSessionApiResponse>;
}

export function createDrizzleSetupService(
  db: DbClient,
  options: SetupServiceOptions,
): SetupService {
  return {
    async getStatus(): Promise<SetupStatusResponse> {
      const [setupRow] = await db
        .select({ completedAt: instanceSetup.completedAt })
        .from(instanceSetup)
        .where(eq(instanceSetup.singletonKey, INSTANCE_SETUP_SINGLETON_KEY))
        .limit(1);

      if (setupRow?.completedAt) {
        return { initialized: true };
      }

      const [existingUser] = await db
        .select({ id: users.id })
        .from(users)
        .where(isNull(users.deletedAt))
        .limit(1);

      return { initialized: Boolean(existingUser) };
    },

    async completeSetup(
      input: CompleteSetupRequest,
      meta: RequestMeta = {},
    ): Promise<AuthSessionApiResponse> {
      const normalizedEmail = normalizeEmail(input.email);
      const passwordHash = await hashPassword(input.password);
      const now = new Date();

      return db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(${SETUP_ADVISORY_LOCK_KEY})`,
        );

        const [setupRow] = await tx
          .select({ completedAt: instanceSetup.completedAt })
          .from(instanceSetup)
          .where(eq(instanceSetup.singletonKey, INSTANCE_SETUP_SINGLETON_KEY))
          .limit(1);

        const [existingUser] = await tx
          .select({ id: users.id })
          .from(users)
          .where(isNull(users.deletedAt))
          .limit(1);

        if (setupRow?.completedAt || existingUser) {
          throw new GoneError(
            "Initial admin setup has already been completed.",
            resolveProblemType("setup-already-completed"),
          );
        }

        const [existingAccount] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(isNull(accounts.deletedAt))
          .orderBy(asc(accounts.createdAt))
          .limit(1);

        let accountId = existingAccount?.id;
        if (!accountId) {
          const [createdAccount] = await tx
            .insert(accounts)
            .values({
              name: "OpenBase",
              slug: "default",
            })
            .returning({ id: accounts.id });

          if (!createdAccount) {
            throw new Error("Failed to create default account during setup.");
          }
          accountId = createdAccount.id;
        }

        const [createdAdmin] = await tx
          .insert(users)
          .values({
            accountId,
            email: normalizedEmail,
            name: null,
            passwordHash,
            role: "admin",
            status: "ACTIVE",
            mustChangePassword: false,
            lastLoginAt: now,
          })
          .returning();

        if (!createdAdmin) {
          throw new Error("Failed to create initial administrator account.");
        }

        await tx
          .insert(instanceSetup)
          .values({
            singletonKey: INSTANCE_SETUP_SINGLETON_KEY,
            completedAt: now,
            completedByUserId: createdAdmin.id,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: instanceSetup.singletonKey,
            set: {
              completedAt: now,
              completedByUserId: createdAdmin.id,
              updatedAt: now,
            },
          });

        const session = await createSessionRecord(tx, {
          userId: createdAdmin.id,
          accountId,
          idleTtlMs: options.sessionIdleTtlMs,
          absoluteTtlMs: options.sessionAbsoluteTtlMs,
          meta,
          now,
        });

        await writeSecurityAuditLog(tx, {
          accountId,
          actorId: createdAdmin.id,
          actorType: "USER",
          action: "setup.completed",
          resource: "instance_setup",
          resourceId: accountId,
          changes: {
            adminEmail: normalizedEmail,
          },
          ipAddress: meta.ipAddress,
        });

        return {
          user: toAuthenticatedUser(createdAdmin),
          sessionToken: session.sessionToken,
          expiresAt: session.expiresAt.toISOString(),
        };
      });
    },
  };
}
