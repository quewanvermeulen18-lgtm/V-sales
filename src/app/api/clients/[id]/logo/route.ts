import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { clientWhere } from "@/lib/rbac/scope-rules";

/**
 * Serves a client's profile picture / logo to signed-in users who may see
 * that client (or the client's own portal users). 404 otherwise, so the
 * existence of a client is not revealed.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const { id } = await params;
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return notFound();
  const user = await getSessionUser();
  if (!user) return notFound();
  let where;
  if (user.permissions.has("clients.view")) where = { AND: [clientWhere(await getScopeContext(user)), { id }] };
  else if (user.permissions.has("portal.view") && user.clientId === id) where = { id };
  else return notFound();
  const c = await db.client.findFirst({ where, select: { logo: true, logoMimeType: true } });
  if (!c?.logo || !c.logoMimeType) return notFound();
  return new Response(new Uint8Array(c.logo), {
    headers: {
      "Content-Type": c.logoMimeType,
      "Content-Length": String(c.logo.length),
      "Cache-Control": "private, max-age=86400",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
