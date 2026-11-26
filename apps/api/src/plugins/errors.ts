import fp from "fastify-plugin";
import type {
  FastifyError,
  FastifyInstance,
  FastifyRequest,
  FastifyReply,
} from "fastify";
import {
  createProblemDetails,
  PROBLEM_TYPES,
  type InvalidParam,
} from "../lib/errors/problem-details";
import { DomainError } from "../lib/errors/domain-errors";

export const errorHandlerPlugin = fp(
  async function (fastify: FastifyInstance) {
    fastify.setErrorHandler(
      (error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
        const correlationId = request.id;

        if (error.validation) {
          const invalidParams: InvalidParam[] = error.validation.map((err) => {
            let name = "unknown";
            if (err.instancePath && err.instancePath.length > 0) {
              name = err.instancePath.startsWith("/")
                ? err.instancePath.slice(1).replace(/\//g, ".")
                : err.instancePath;
            } else if (
              err.params &&
              typeof err.params === "object" &&
              "missingProperty" in err.params &&
              typeof err.params.missingProperty === "string"
            ) {
              name = err.params.missingProperty;
            }

            return {
              name,
              reason: err.message || "Invalid value",
            };
          });

          const problem = createProblemDetails({
            status: 400,
            type: PROBLEM_TYPES.VALIDATION_ERROR,
            title: "Validation Failed",
            detail: `The request body or parameters failed validation on ${invalidParams.length} field(s).`,
            instance: request.raw.url,
            invalidParams,
            correlationId,
          });

          return reply.code(400).type("application/problem+json").send(problem);
        }

        if (error instanceof DomainError) {
          const problem = createProblemDetails({
            status: error.statusCode,
            type: error.type,
            title: error.title,
            detail: error.message,
            instance: request.raw.url,
            correlationId,
          });

          return reply
            .code(error.statusCode)
            .type("application/problem+json")
            .send(problem);
        }

        const statusCode = error.statusCode ?? 500;

        if (statusCode >= 500) {
          request.log.error(
            { err: error, correlationId },
            "Unhandled server error occurred",
          );

          const detail =
            process.env.NODE_ENV === "production"
              ? "An internal server error occurred. Please contact support with the correlation ID."
              : error.message || "Internal Server Error";

          const problem = createProblemDetails({
            status: 500,
            type: PROBLEM_TYPES.INTERNAL_SERVER_ERROR,
            title: "Internal Server Error",
            detail,
            instance: request.raw.url,
            correlationId,
          });

          return reply.code(500).type("application/problem+json").send(problem);
        }

        const problem = createProblemDetails({
          status: statusCode,
          title: error.name || "Request Error",
          detail: error.message || "The request could not be processed.",
          instance: request.raw.url,
          correlationId,
        });

        return reply
          .code(statusCode)
          .type("application/problem+json")
          .send(problem);
      },
    );

    fastify.setNotFoundHandler(
      (request: FastifyRequest, reply: FastifyReply) => {
        const problem = createProblemDetails({
          status: 404,
          type: PROBLEM_TYPES.NOT_FOUND,
          title: "Not Found",
          detail: `Route ${request.method} ${request.url} not found.`,
          instance: request.raw.url,
          correlationId: request.id,
        });

        return reply.code(404).type("application/problem+json").send(problem);
      },
    );
  },
  {
    name: "error-handler-plugin",
  },
);
