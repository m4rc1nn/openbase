import { handleProxyRequest } from "@/lib/bff/proxy";

export const dynamic = "force-dynamic";

interface ProxyRouteContext {
  readonly params: Promise<{ readonly path: string[] }>;
}

async function dispatchProxy(
  request: Request,
  context: ProxyRouteContext,
): Promise<Response> {
  const { path } = await context.params;
  return handleProxyRequest(request, path);
}

export async function GET(
  request: Request,
  context: ProxyRouteContext,
): Promise<Response> {
  return dispatchProxy(request, context);
}

export async function POST(
  request: Request,
  context: ProxyRouteContext,
): Promise<Response> {
  return dispatchProxy(request, context);
}

export async function PATCH(
  request: Request,
  context: ProxyRouteContext,
): Promise<Response> {
  return dispatchProxy(request, context);
}

export async function DELETE(
  request: Request,
  context: ProxyRouteContext,
): Promise<Response> {
  return dispatchProxy(request, context);
}

export async function PUT(
  request: Request,
  context: ProxyRouteContext,
): Promise<Response> {
  return dispatchProxy(request, context);
}
