import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  createRemoteJWKSet,
  importSPKI,
  jwtVerify,
  type JWTPayload,
} from "jose";
import { eq } from "drizzle-orm";
import {
  apiKeys,
  userSessions,
  users,
  type DbClient,
} from "@openbase/database";
import { hashApiKey, hashOpaqueToken } from "@openbase/security";
import {
  ROLE_SCOPE_PRESETS,
  hasAllScopes,
  hasAnyScope,
  isRole,
  parsePermissions,
  type AuthContext,
  type Permission,
  type Role,
} from "@openbase/authorization";
import {
  createProblemDetails,
  PROBLEM_TYPES,
  resolveProblemType,
} from "../lib/errors/problem-details";
import type { Env } from "../config/env";
import { parseCookieValue } from "../services/auth-helpers";

export interface ApiKeyRecord {
  id: string;
  accountId: string;
  keyPrefix: string;
  role: Role;
  scopes: readonly Permission[];
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
}

export interface SessionRecord {
  sessionId: string;
  userId: string;
  accountId: string;
  role: Role;
  status: "ACTIVE" | "DISABLED";
  mustChangePassword: boolean;
  deletedAt: Date | null;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  revokedAt: Date | null;
  lastSeenAt: Date | null;
}

export interface SessionContext {
  sessionId: string;
  userId: string;
  mustChangePassword: boolean;
}

export interface AuthPluginOptions {
  env: Env;
  getDb: () => DbClient | undefined;
  findApiKeyByHash?: (keyHash: string) => Promise<ApiKeyRecord | undefined>;
  touchApiKeyLastUsed?: (id: string, usedAt: Date) => Promise<void>;
  findSessionByTokenHash?: (
    tokenHash: string,
  ) => Promise<SessionRecord | undefined>;
  touchSessionLastSeen?: (
    sessionId: string,
    seenAt: Date,
    nextExpiresAt: Date,
  ) => Promise<void>;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
    sessionContext?: SessionContext;
  }

  interface FastifyInstance {
    authenticate: (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => Promise<void>;
    requireScopes: (
      scopes: readonly Permission[],
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAnyScope: (
      scopes: readonly Permission[],
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

const LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

const PASSWORD_CHANGE_ALLOWED_ROUTES = new Set([
  "/api/v1/auth/me",
  "/api/v1/auth/password",
  "/api/v1/auth/logout",
  "/api/v1/auth/logout-all",
]);

function sendUnauthorized(
  request: FastifyRequest,
  reply: FastifyReply,
  detail: string,
) {
  const problem = createProblemDetails({
    status: 401,
    type: PROBLEM_TYPES.UNAUTHORIZED,
    title: "Unauthorized",
    detail,
    instance: request.raw.url,
    correlationId: request.id,
  });
  return reply.code(401).type("application/problem+json").send(problem);
}

function sendForbidden(
  request: FastifyRequest,
  reply: FastifyReply,
  detail: string,
  type: string = PROBLEM_TYPES.FORBIDDEN,
) {
  const problem = createProblemDetails({
    status: 403,
    type,
    title: "Forbidden",
    detail,
    instance: request.raw.url,
    correlationId: request.id,
  });
  return reply.code(403).type("application/problem+json").send(problem);
}

function extractSessionToken(
  request: FastifyRequest,
  cookieName: string,
): string | undefined {
  const sessionHeader = request.headers["x-openbase-session"];
  if (typeof sessionHeader === "string" && sessionHeader.trim().length > 0) {
    return sessionHeader.trim();
  }

  const cookieHeader = request.headers.cookie;
  if (typeof cookieHeader === "string" && cookieHeader.length > 0) {
    return parseCookieValue(cookieHeader, cookieName);
  }

  return undefined;
}

function extractApiKeyHeader(request: FastifyRequest): string | undefined {
  const xApiKey = request.headers["x-api-key"];
  if (typeof xApiKey === "string" && xApiKey.trim().length > 0) {
    return xApiKey.trim();
  }

  const authHeader = request.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("ApiKey ")) {
    const token = authHeader.slice("ApiKey ".length).trim();
    if (token.length > 0) {
      return token;
    }
  }

  return undefined;
}

function extractBearerToken(request: FastifyRequest): string | undefined {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token.length > 0) {
      return token;
    }
  }
  return undefined;
}

function parseJwtClaims(payload: JWTPayload): AuthContext | undefined {
  const sub = payload.sub;
  const accountId = payload.accountId;
  const role = payload.role;
  const rawScopes = payload.scopes;

  if (
    typeof sub !== "string" ||
    sub.length === 0 ||
    typeof accountId !== "string" ||
    accountId.length === 0 ||
    !isRole(role) ||
    !Array.isArray(rawScopes)
  ) {
    return undefined;
  }

  const scopes = parsePermissions(rawScopes);
  if (!scopes) {
    return undefined;
  }

  return {
    actorId: sub,
    accountId,
    actorType: "user",
    role,
    scopes,
  };
}

function normalizePathname(rawUrl: string | undefined): string {
  if (!rawUrl) {
    return "";
  }
  const queryIndex = rawUrl.indexOf("?");
  return queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl;
}

export const authPlugin = fp(
  async function (fastify: FastifyInstance, options: AuthPluginOptions) {
    const { env, getDb } = options;

    fastify.decorateRequest("auth", undefined);
    fastify.decorateRequest("sessionContext", undefined);

    const algorithms = env.JWT_ALGORITHMS.split(",")
      .map((a) => a.trim())
      .filter((a) => a.length > 0);

    const jwks = env.JWT_JWKS_URI
      ? createRemoteJWKSet(new URL(env.JWT_JWKS_URI))
      : undefined;

    let publicKey: CryptoKey | undefined;
    if (env.JWT_PUBLIC_KEY) {
      const primaryAlg = algorithms[0] ?? "RS256";
      publicKey = await importSPKI(
        env.JWT_PUBLIC_KEY.replace(/\\n/g, "\n"),
        primaryAlg,
      );
    }

    const findSession = async (
      tokenHash: string,
    ): Promise<SessionRecord | undefined> => {
      if (options.findSessionByTokenHash) {
        return options.findSessionByTokenHash(tokenHash);
      }
      const db = getDb();
      if (!db) {
        return undefined;
      }

      const [record] = await db
        .select({
          sessionId: userSessions.id,
          userId: users.id,
          accountId: users.accountId,
          role: users.role,
          status: users.status,
          mustChangePassword: users.mustChangePassword,
          deletedAt: users.deletedAt,
          expiresAt: userSessions.expiresAt,
          absoluteExpiresAt: userSessions.absoluteExpiresAt,
          revokedAt: userSessions.revokedAt,
          lastSeenAt: userSessions.lastSeenAt,
        })
        .from(userSessions)
        .innerJoin(users, eq(userSessions.userId, users.id))
        .where(eq(userSessions.tokenHash, tokenHash))
        .limit(1);

      if (!record || !isRole(record.role)) {
        return undefined;
      }

      return {
        ...record,
        role: record.role,
      };
    };

    const touchSession = (record: SessionRecord, now: Date) => {
      if (
        record.lastSeenAt &&
        now.getTime() - record.lastSeenAt.getTime() < LAST_USED_THROTTLE_MS
      ) {
        return;
      }

      const nextIdleMs = now.getTime() + env.SESSION_IDLE_TTL_MS;
      const cappedMs = Math.min(nextIdleMs, record.absoluteExpiresAt.getTime());
      const nextExpiresAt = new Date(cappedMs);

      const updatePromise = options.touchSessionLastSeen
        ? options.touchSessionLastSeen(record.sessionId, now, nextExpiresAt)
        : (() => {
            const db = getDb();
            if (!db) return Promise.resolve();
            return db
              .update(userSessions)
              .set({ lastSeenAt: now, expiresAt: nextExpiresAt })
              .where(eq(userSessions.id, record.sessionId))
              .then(() => undefined);
          })();

      void updatePromise.catch((err: unknown) => {
        fastify.log.warn(
          { err, sessionId: record.sessionId },
          "Failed to update user_sessions.last_seen_at",
        );
      });
    };

    const findApiKey = async (
      keyHash: string,
    ): Promise<ApiKeyRecord | undefined> => {
      if (options.findApiKeyByHash) {
        return options.findApiKeyByHash(keyHash);
      }
      const db = getDb();
      if (!db) {
        return undefined;
      }
      const [record] = await db
        .select({
          id: apiKeys.id,
          accountId: apiKeys.accountId,
          keyPrefix: apiKeys.keyPrefix,
          role: apiKeys.role,
          scopes: apiKeys.scopes,
          expiresAt: apiKeys.expiresAt,
          revokedAt: apiKeys.revokedAt,
          lastUsedAt: apiKeys.lastUsedAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.keyHash, keyHash))
        .limit(1);

      if (!record || !isRole(record.role)) {
        return undefined;
      }
      const validatedScopes = parsePermissions(record.scopes);
      if (!validatedScopes) {
        return undefined;
      }

      return {
        ...record,
        role: record.role,
        scopes: validatedScopes,
      };
    };

    const touchLastUsed = (record: ApiKeyRecord) => {
      const now = new Date();
      if (
        record.lastUsedAt &&
        now.getTime() - record.lastUsedAt.getTime() < LAST_USED_THROTTLE_MS
      ) {
        return;
      }

      const updatePromise = options.touchApiKeyLastUsed
        ? options.touchApiKeyLastUsed(record.id, now)
        : (() => {
            const db = getDb();
            if (!db) return Promise.resolve();
            return db
              .update(apiKeys)
              .set({ lastUsedAt: now })
              .where(eq(apiKeys.id, record.id))
              .then(() => undefined);
          })();

      void updatePromise.catch((err: unknown) => {
        fastify.log.warn(
          { err, keyPrefix: record.keyPrefix },
          "Failed to update api_keys.last_used_at",
        );
      });
    };

    fastify.decorate(
      "authenticate",
      async function (request: FastifyRequest, reply: FastifyReply) {
        const sessionToken = extractSessionToken(
          request,
          env.SESSION_COOKIE_NAME,
        );
        if (sessionToken) {
          const tokenHash = hashOpaqueToken(sessionToken);
          const session = await findSession(tokenHash);
          const now = new Date();

          if (
            !session ||
            session.revokedAt !== null ||
            session.expiresAt <= now ||
            session.absoluteExpiresAt <= now ||
            session.deletedAt !== null ||
            session.status !== "ACTIVE"
          ) {
            return sendUnauthorized(
              request,
              reply,
              "Invalid or expired session.",
            );
          }

          touchSession(session, now);

          request.auth = {
            actorId: session.userId,
            accountId: session.accountId,
            actorType: "user",
            role: session.role,
            scopes: [...ROLE_SCOPE_PRESETS[session.role]],
          };
          request.sessionContext = {
            sessionId: session.sessionId,
            userId: session.userId,
            mustChangePassword: session.mustChangePassword,
          };

          if (session.mustChangePassword) {
            const pathname = normalizePathname(request.raw.url);
            if (!PASSWORD_CHANGE_ALLOWED_ROUTES.has(pathname)) {
              return sendForbidden(
                request,
                reply,
                "Password change is required before accessing this resource.",
                resolveProblemType("password-change-required"),
              );
            }
          }

          return;
        }

        const apiKeyPlain = extractApiKeyHeader(request);
        if (apiKeyPlain) {
          const keyHash = hashApiKey(apiKeyPlain);
          const record = await findApiKey(keyHash);

          if (!record) {
            return sendUnauthorized(request, reply, "Invalid API key.");
          }
          if (record.revokedAt !== null) {
            return sendUnauthorized(
              request,
              reply,
              "API key has been revoked.",
            );
          }
          if (record.expiresAt !== null && record.expiresAt <= new Date()) {
            return sendUnauthorized(request, reply, "API key has expired.");
          }

          touchLastUsed(record);

          request.auth = {
            actorId: record.id,
            accountId: record.accountId,
            actorType: "api_key",
            role: record.role,
            scopes: record.scopes,
          };
          return;
        }

        const bearerToken = extractBearerToken(request);
        if (bearerToken) {
          if (!jwks && !publicKey) {
            return sendUnauthorized(
              request,
              reply,
              "JWT verification is not configured.",
            );
          }

          try {
            const verifyOptions = {
              algorithms,
              issuer: env.JWT_ISSUER,
              audience: env.JWT_AUDIENCE,
            };

            let payload: JWTPayload;
            if (jwks) {
              ({ payload } = await jwtVerify(bearerToken, jwks, verifyOptions));
            } else if (publicKey) {
              ({ payload } = await jwtVerify(
                bearerToken,
                publicKey,
                verifyOptions,
              ));
            } else {
              return sendUnauthorized(
                request,
                reply,
                "JWT verification is not configured.",
              );
            }

            const authContext = parseJwtClaims(payload);
            if (!authContext) {
              return sendUnauthorized(
                request,
                reply,
                "JWT token is missing required tenant or authorization claims.",
              );
            }

            request.auth = authContext;
            return;
          } catch {
            return sendUnauthorized(
              request,
              reply,
              "Invalid or expired bearer token.",
            );
          }
        }

        return sendUnauthorized(
          request,
          reply,
          "Authentication credentials are required.",
        );
      },
    );

    fastify.decorate(
      "requireScopes",
      function (requiredScopes: readonly Permission[]) {
        return async function (request: FastifyRequest, reply: FastifyReply) {
          if (!request.auth) {
            return sendUnauthorized(
              request,
              reply,
              "Authentication credentials are required.",
            );
          }

          if (!hasAllScopes(request.auth, requiredScopes)) {
            return sendForbidden(
              request,
              reply,
              `Missing required scope(s): ${requiredScopes.join(", ")}.`,
            );
          }
        };
      },
    );

    fastify.decorate(
      "requireAnyScope",
      function (allowedScopes: readonly Permission[]) {
        return async function (request: FastifyRequest, reply: FastifyReply) {
          if (!request.auth) {
            return sendUnauthorized(
              request,
              reply,
              "Authentication credentials are required.",
            );
          }

          if (!hasAnyScope(request.auth, allowedScopes)) {
            return sendForbidden(
              request,
              reply,
              `Missing required scope (one of): ${allowedScopes.join(", ")}.`,
            );
          }
        };
      },
    );
  },
  {
    name: "auth-plugin",
  },
);
