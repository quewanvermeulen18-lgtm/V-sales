import { isPeriod, periodRange } from "@/lib/dates";
import { apiError, authenticateApi } from "@/server/api-auth";
import { agencyFigures } from "@/server/automation/engine";

export const dynamic = "force-dynamic";

/** GET /api/v1/summary?period=month — agency figures counted from records. Scope: reports:read */
export async function GET(request: Request) {
  const caller = await authenticateApi(request, "reports:read");
  if (caller instanceof Response) return caller;
  const period = new URL(request.url).searchParams.get("period") ?? "month";
  if (!isPeriod(period)) return apiError(400, "`period` must be one of today, week, month, quarter, year, all.");
  const r = periodRange(period);
  const figures = await agencyFigures({ start: r.start ?? new Date(0), end: r.end });
  return Response.json({ data: { period, from: r.start?.toISOString() ?? null, to: r.end.toISOString(), ...figures } }, { headers: { "Cache-Control": "no-store" } });
}
