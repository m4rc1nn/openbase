import fp from "fastify-plugin";
import fastifySwagger from "@fastify/swagger";
import fastifySwaggerUi from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";
import type { Env } from "../config/env";

export interface SwaggerPluginOptions {
  env: Env;
}

export const swaggerPlugin = fp<SwaggerPluginOptions>(
  async function (fastify: FastifyInstance, options: SwaggerPluginOptions) {
    if (!options.env.ENABLE_SWAGGER) {
      return;
    }

    await fastify.register(fastifySwagger, {
      openapi: {
        openapi: "3.1.0",
        info: {
          title: "OpenBase API",
          description:
            "Self-hosted multi-channel e-commerce integration and order management API.",
          version: "1.0.0",
        },
        components: {
          securitySchemes: {
            bearerAuth: {
              type: "http",
              scheme: "bearer",
              bearerFormat: "JWT",
            },
            apiKeyAuth: {
              type: "apiKey",
              in: "header",
              name: "x-api-key",
            },
          },
        },
      },
    });

    await fastify.register(fastifySwaggerUi, {
      routePrefix: "/docs",
      uiConfig: {
        docExpansion: "list",
        deepLinking: false,
      },
    });
  },
  {
    name: "swagger-plugin",
  },
);
