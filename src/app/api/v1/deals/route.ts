import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { apiError, authenticateApi, clampLimit, parseSince } from "@/server/api-auth";

export const dynamic = "force-dynamic";

const STATUSES = ["PENDING", "CONFIRMED", "CANCELLED", "REFUNDED"] as const;

/** GET /api/v1/deals?since=ISO&status=CONFIRMED&limit=50&cursor=<id> — sales, newest close first. Scope: deals:read */
export async function GET(request: Request) {
  const caller = await authenticateApi(request, "deals:read");
  if (caller instanceof Response) return caller;
  const url = new URL(request.url);
  const since = parseSince(url.searchParams.get("since"));
  if (since === "invalid") return apiError(400, "`since` must be an ISO date-time.");
  const status = url.searchParams.get("status");
  if (status && !(STATUSES as readonly string[]).includes(status)) return apiError(400, `\`status\` must be one of ${STATUSES.join(", ")}.`);
  const limit = clampLimit(url.searchParams.get("limit"));
  const cursor = url.searchParams.get("cursor");
  const where: Prisma.DealWhereInput = { ...(since ? { closedAt: { gte: since } } : {}), ...(status ? { status: status as (typeof STATUSES)[number] } : {}) };
  const rows = await db.deal.findMany({
    where,
    select: { id: true, title: true, status: true, dealValue: true, agencyRevenue: true, currency: true, closedAt: true, clientId: true, campaignId: true, setterId: true, closerId: true, client: { select: { companyName: true } } },
    orderBy: [{ closedAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, limit);
  return Response.json(
    {
      data: page.map(({ client, ...d }) => ({ ...d, clientName: client.companyName, dealValue: d.dealValue.toFixed(2), agencyRevenue: d.agencyRevenue.toFixed(2) })),
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
