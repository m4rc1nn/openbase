import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  AuthMessageResponseSchema,
  AuthSessionApiResponseSchema,
  AuthUserResponseSchema,
  ChangePasswordRequestSchema,
  LoginRequestSchema,
  ProblemDetailsSchema,
  ResetPasswordRequestSchema,
  parseFeatureFlagsFromEnv,
  type FeatureFlags,
} from "@openbase/contracts";
import type { AuthService } from "../../services/auth.service";
import { UnauthorizedError } from "../../lib/errors/domain-errors";

export interface AuthRouteOptions {
  service?: AuthService;
  getFeatureFlags?: () => FeatureFlags;
}

export const authRoutes: FastifyPluginAsyncTypebox<AuthRouteOptions> = async (
  fastify,
  options,
) => {
  const getService = (): AuthService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Authentication service is not configured.",
      );
    }
    return options.service;
  };

  fastify.post(
    "/auth/login",
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: 15 * 60 * 1000,
        },
      },
      schema: {
        tags: ["Auth"],
        summary: "Authenticate with email and password",
        body: LoginRequestSchema,
        response: {
          200: AuthSessionApiResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          429: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      const userAgentHeader = request.headers["user-agent"];
      return getService().login(request.body, {
        ipAddress: request.ip,
        userAgent:
          typeof userAgentHeader === "string" ? userAgentHeader : undefined,
      });
    },
  );

  fastify.get(
    "/auth/me",
    {
      onRequest: [fastify.authenticate],
      schema: {
        tags: ["Auth"],
        summary: "Get the currently authenticated user profile and scopes",
        response: {
          200: AuthUserResponseSchema,
          401: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const user = await getService().getMe(request.auth);
      const features = options.getFeatureFlags
        ? options.getFeatureFlags()
        : parseFeatureFlagsFromEnv(process.env);
      return { user, features };
    },
  );

  fastify.post(
    "/auth/logout",
    {
      onRequest: [fastify.authenticate],
      schema: {
        tags: ["Auth"],
        summary: "Revoke the current interactive session",
        response: {
          200: AuthMessageResponseSchema,
          401: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      await getService().logout(
        request.auth,
        request.sessionContext?.sessionId,
        { ipAddress: request.ip },
      );
      return { ok: true };
    },
  );

  fastify.post(
    "/auth/logout-all",
    {
      onRequest: [fastify.authenticate],
      schema: {
        tags: ["Auth"],
        summary: "Revoke all active sessions for the current user",
        response: {
          200: AuthMessageResponseSchema,
          401: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      await getService().logoutAll(request.auth, { ipAddress: request.ip });
      return { ok: true };
    },
  );

  fastify.post(
    "/auth/password",
    {
      onRequest: [fastify.authenticate],
      config: {
        rateLimit: {
          max: 10,
          timeWindow: 15 * 60 * 1000,
        },
      },
      schema: {
        tags: ["Auth"],
        summary: "Change password for the current authenticated user",
        body: ChangePasswordRequestSchema,
        response: {
          200: AuthUserResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          429: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const user = await getService().changePassword(
        request.auth,
        request.sessionContext?.sessionId,
        request.body,
        { ipAddress: request.ip },
      );
      return { user };
    },
  );

  fastify.post(
    "/auth/reset-password",
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: 15 * 60 * 1000,
        },
      },
      schema: {
        tags: ["Auth"],
        summary:
          "Set or reset a user password using a single-use invite or reset token",
        body: ResetPasswordRequestSchema,
        response: {
          200: AuthMessageResponseSchema,
          400: ProblemDetailsSchema,
          429: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      await getService().resetPassword(request.body, {
        ipAddress: request.ip,
      });
      return { ok: true };
    },
  );
};
