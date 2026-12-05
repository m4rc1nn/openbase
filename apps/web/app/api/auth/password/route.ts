import { handleChangePassword } from "@/lib/bff/auth-routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleChangePassword(request);
}
