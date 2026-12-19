import { randomUUID } from "node:crypto";
import { createProblemDetails } from "@openbase/contracts";

export function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-request-id")?.trim();
  if (incoming && incoming.length > 0 && incoming.length <= 128) {
    return incoming;
  }
  return randomUUID();
}

export function createProblemResponse(params: {
  status: number;
  type?: string;
  title: string;
  detail: string;
  correlationId: string;
  extraHeaders?: Record<string, string>;
}): Response {
  const headers = new Headers({
    "content-type": "application/problem+json; charset=utf-8",
    "x-request-id": params.correlationId,
    "cache-control": "no-store",
  });

  if (params.extraHeaders) {
    for (const [key, value] of Object.entries(params.extraHeaders)) {
      headers.set(key, value);
    }
  }

  const problem = createProblemDetails({
    status: params.status,
    type: params.type,
    title: params.title,
    detail: params.detail,
    correlationId: params.correlationId,
  });

  return new Response(JSON.stringify(problem), {
    status: params.status,
    headers,
  });
}
