import { Type } from "@sinclair/typebox";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  BatchShipmentLabelsQuerySchema,
  BatchShipmentLabelsRequestSchema,
  CancelShipmentResponseSchema,
  DispatchIdParamSchema,
  DispatchShipmentHeadersSchema,
  DispatchShipmentRequestSchema,
  DispatchShipmentResponseSchema,
  OrderIdParamSchema,
  ProblemDetailsSchema,
  ShipmentDispatchStatusResponseSchema,
  ShipmentLabelQuerySchema,
  ShipmentTrackingResponseSchema,
  WzaCreatePickupRequestSchema,
  WzaCreatePickupResponseSchema,
  WzaDeliveryProposalsQuerySchema,
  WzaDeliveryProposalsResponseSchema,
  WzaPickupProposalsRequestSchema,
  WzaPickupProposalsResponseSchema,
  WzaProtocolRequestSchema,
} from "@openbase/contracts";
import type { ShipmentsService } from "../../services/shipments.service";
import { UnauthorizedError } from "../../lib/errors/domain-errors";

export interface ShipmentsRouteOptions {
  service?: ShipmentsService;
}

export const shipmentsRoutes: FastifyPluginAsyncTypebox<
  ShipmentsRouteOptions
> = async (fastify, options) => {
  const getService = (): ShipmentsService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Shipments service is not configured.",
      );
    }
    return options.service;
  };

  fastify.post(
    "/shipments",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:create"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Idempotently enqueue courier shipment creation via outbox",
        headers: DispatchShipmentHeadersSchema,
        body: DispatchShipmentRequestSchema,
        response: {
          202: DispatchShipmentResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const idempotencyKey = request.headers["idempotency-key"];
      const dispatched = await getService().dispatchShipment(
        request.auth,
        request.body,
        idempotencyKey,
      );
      return reply.code(202).send(dispatched);
    },
  );

  fastify.get(
    "/shipments/dispatches/:dispatchId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:read"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Poll asynchronous shipment dispatch status",
        params: DispatchIdParamSchema,
        response: {
          200: ShipmentDispatchStatusResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().getDispatchStatus(
        request.auth,
        request.params.dispatchId,
      );
    },
  );

  fastify.get(
    "/shipments/:orderId/label",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:read"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Stream shipping waybill label binary (PDF/ZPL/EPL)",
        params: OrderIdParamSchema,
        querystring: ShipmentLabelQuerySchema,
        response: {
          200: Type.Unknown(),
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const label = await getService().getShipmentLabel(
        request.auth,
        request.params.orderId,
      );
      const disposition =
        request.query.disposition === "inline" ? "inline" : "attachment";

      reply.header("Content-Type", label.contentType);
      reply.header(
        "Content-Disposition",
        `${disposition}; filename="${label.filename}"`,
      );
      reply.header("X-Content-Type-Options", "nosniff");
      if (label.contentLength !== undefined) {
        reply.header("Content-Length", label.contentLength);
      }
      return reply.send(label.stream);
    },
  );

  fastify.post(
    "/shipments/labels/batch",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:read"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary:
          "Merge multiple 100x150 mm PDF shipping labels into a single printable PDF",
        querystring: BatchShipmentLabelsQuerySchema,
        body: BatchShipmentLabelsRequestSchema,
        response: {
          200: Type.Unknown(),
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const batch = await getService().getBatchShipmentLabelsPdf(
        request.auth,
        request.body.orderIds,
      );
      const disposition =
        request.query.disposition === "attachment" ? "attachment" : "inline";

      reply.header("Content-Type", batch.contentType);
      reply.header(
        "Content-Disposition",
        `${disposition}; filename="${batch.filename}"`,
      );
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("X-OpenBase-Labels-Count", String(batch.mergedCount));
      reply.header("X-OpenBase-Labels-Skipped", String(batch.skippedCount));
      if (batch.contentLength !== undefined) {
        reply.header("Content-Length", batch.contentLength);
      }
      return reply.send(batch.stream);
    },
  );

  fastify.get(
    "/shipments/:orderId/tracking",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:read"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Get live courier tracking status for an order shipment",
        params: OrderIdParamSchema,
        response: {
          200: ShipmentTrackingResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().getTrackingStatus(
        request.auth,
        request.params.orderId,
      );
    },
  );

  fastify.get(
    "/orders/:orderId/wza/delivery-proposals",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:read"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary:
          "Fetch Allegro WzA delivery proposals and options for a specific order",
        params: OrderIdParamSchema,
        querystring: WzaDeliveryProposalsQuerySchema,
        response: {
          200: WzaDeliveryProposalsResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().getWzaDeliveryProposals(
        request.auth,
        request.params.orderId,
        request.query.courierIntegrationId,
      );
    },
  );

  fastify.post(
    "/shipments/:orderId/cancel",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:cancel"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Cancel active shipment for an order",
        params: OrderIdParamSchema,
        response: {
          200: CancelShipmentResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().cancelShipment(request.auth, request.params.orderId);
    },
  );

  fastify.post(
    "/shipments/wza/protocol",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:read"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Download Wysylam z Allegro dispatch protocol PDF",
        querystring: ShipmentLabelQuerySchema,
        body: WzaProtocolRequestSchema,
        response: {
          200: Type.Unknown(),
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const protocol = await getService().downloadWzaProtocolPdf(
        request.auth,
        request.body.orderIds,
      );
      const disposition =
        request.query.disposition === "attachment" ? "attachment" : "inline";

      reply.header("Content-Type", protocol.contentType);
      reply.header(
        "Content-Disposition",
        `${disposition}; filename="${protocol.filename}"`,
      );
      reply.header("X-Content-Type-Options", "nosniff");
      if (protocol.contentLength !== undefined) {
        reply.header("Content-Length", protocol.contentLength);
      }
      return reply.send(protocol.stream);
    },
  );

  fastify.post(
    "/shipments/wza/pickup-proposals",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:read"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Fetch available courier pickup times for WzA shipments",
        body: WzaPickupProposalsRequestSchema,
        response: {
          200: WzaPickupProposalsResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().getWzaPickupProposals(request.auth, request.body);
    },
  );

  fastify.post(
    "/shipments/wza/pickups",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:create"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Schedule a courier pickup for WzA shipments",
        body: WzaCreatePickupRequestSchema,
        response: {
          200: WzaCreatePickupResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().createWzaPickup(request.auth, request.body);
    },
  );
};
