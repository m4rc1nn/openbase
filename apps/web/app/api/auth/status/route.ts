import { handleAuthStatus } from "@/lib/bff/auth-routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleAuthStatus(request);
}
