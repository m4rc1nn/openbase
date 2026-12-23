import type { AuthContext } from "@openbase/authorization";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import { ManualOrderSchema, CountSchema } from "@openbase/contracts";
import type { AppServices } from "../../services/index";
export const stockRoutes: FastifyPluginAsyncTypebox<{
  services: AppServices;
}> = async (app, { services }) => {
  function auth(value: AuthContext | null | undefined) {
    if (!value) throw app.httpErrors.unauthorized();
    return value;
  }
  function service() {
    if (!services.stockOperations) throw app.httpErrors.serviceUnavailable();
    return services.stockOperations;
  }
  const write = [
    app.authenticate,
    app.requireScopes(["inventory:read", "inventory:write"]),
  ];
  app.get(
    "/inventory/choices",
    { onRequest: [app.authenticate, app.requireScopes(["inventory:read"])] },
    async (r) => service().choices(auth(r.auth)),
  );
  app.get("/inventory/counts", { onRequest: write }, async (r) =>
    service().history(auth(r.auth)),
  );
  app.get(
    "/inventory/counts/:id",
    {
      onRequest: write,
      schema: { params: Type.Object({ id: Type.String({ format: "uuid" }) }) },
    },
    async (r) => {
      const sheet = await service().sheet(auth(r.auth), r.params.id);
      if (!sheet) throw app.httpErrors.notFound();
      return sheet;
    },
  );
  app.post(
    "/inventory/counts",
    { onRequest: write, schema: { body: CountSchema }, bodyLimit: 16000000 },
    async (r) => service().save(auth(r.auth), r.body),
  );
  app.post(
    "/orders/manual",
    {
      onRequest: [
        app.authenticate,
        app.requireScopes(["orders:write", "inventory:read"]),
      ],
      schema: { body: ManualOrderSchema },
    },
    async (r) => service().create(auth(r.auth), r.body),
  );
};
