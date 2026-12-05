import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  CreateUserRequestSchema,
  CreateUserResponseSchema,
  IssuePasswordResetResponseSchema,
  ListUsersResponseSchema,
  ProblemDetailsSchema,
  UpdateUserRequestSchema,
  UserSummarySchema,
  UuidParamSchema,
} from "@openbase/contracts";
import type { UsersService } from "../../services/users.service";
import { UnauthorizedError } from "../../lib/errors/domain-errors";

export interface UsersRouteOptions {
  service?: UsersService;
}

export const usersRoutes: FastifyPluginAsyncTypebox<UsersRouteOptions> = async (
  fastify,
  options,
) => {
  const getService = (): UsersService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Users service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/users",
    {
      onRequest: [fastify.authenticate, fastify.requireScopes(["users:read"])],
      schema: {
        tags: ["Users"],
        summary: "List users in the authenticated account",
        response: {
          200: ListUsersResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().listUsers(request.auth.accountId);
    },
  );

  fastify.post(
    "/users",
    {
      onRequest: [fastify.authenticate, fastify.requireScopes(["users:write"])],
      schema: {
        tags: ["Users"],
        summary:
          "Create a new team user (invite link by default, or temporary password)",
        body: CreateUserRequestSchema,
        response: {
          201: CreateUserResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const created = await getService().createUser(
        request.auth,
        request.body,
        { ipAddress: request.ip },
      );
      return reply.code(201).send(created);
    },
  );

  fastify.patch(
    "/users/:id",
    {
      onRequest: [fastify.authenticate, fastify.requireScopes(["users:write"])],
      schema: {
        tags: ["Users"],
        summary: "Update user role, display name, or active/disabled status",
        params: UuidParamSchema,
        body: UpdateUserRequestSchema,
        response: {
          200: UserSummarySchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().updateUser(
        request.auth,
        request.params.id,
        request.body,
        { ipAddress: request.ip },
      );
    },
  );

  fastify.post(
    "/users/:id/reset-password",
    {
      onRequest: [fastify.authenticate, fastify.requireScopes(["users:write"])],
      schema: {
        tags: ["Users"],
        summary:
          "Generate a single-use password reset token for an active user",
        params: UuidParamSchema,
        response: {
          201: IssuePasswordResetResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const issued = await getService().issuePasswordReset(
        request.auth,
        request.params.id,
        { ipAddress: request.ip },
      );
      return reply.code(201).send(issued);
    },
  );
};
