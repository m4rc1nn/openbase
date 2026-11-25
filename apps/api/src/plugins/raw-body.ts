import fp from "fastify-plugin";
import fastifyRawBody from "fastify-raw-body";
import type { FastifyInstance } from "fastify";

export const rawBodyPlugin = fp(
  async function (fastify: FastifyInstance) {
    await fastify.register(fastifyRawBody, {
      field: "rawBody",
      global: false,
      encoding: false,
      runFirst: true,
      routes: [],
    });
  },
  {
    name: "raw-body-plugin",
  },
);
