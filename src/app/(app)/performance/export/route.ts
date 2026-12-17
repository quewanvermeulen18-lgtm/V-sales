import { getSessionUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { isPeriod } from "@/lib/dates";
import { toCsv } from "@/lib/performance";
import { getPerformance, parsePerformanceFilters } from "@/server/performance";

export const dynamic = "force-dynamic";

const POSITION: Record<string, string> = { APPOINTMENT_SETTER: "Setter", SALES_CLOSER: "Closer", SALES_MANAGER: "Sales manager" };
const r2 = (n: number | null) => (n === null ? null : Math.round(n * 1000) / 10);

/** CSV of the per-person performance report for the chosen period and filters, scoped like the page. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user || !user.permissions.has("performance.view")) return new Response("Not found", { status: 404 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const f = parsePerformanceFilters(sp, isPeriod);
  const data = await getPerformance(user, f);
  const csv = toCsv(
    ["Name", "Role", "Team", "Calls", "Outreach", "Leads contacted", "Appointments set", "Show rate %", "Deals set", "Calls held", "Deals closed", "Close rate %", `Sales value (${data.base})`, `Agency revenue (${data.base})`, "Not converted"],
    data.people.map((p) => [
      p.name, POSITION[p.position] ?? p.position, p.team, p.calls, p.touches, p.leadsContacted, p.appointmentsSet, r2(p.showRate), p.dealsSet, p.callsHeld, p.dealsClosed, r2(p.closeRate), p.salesValue, p.revenue,
      Object.entries(p.unconverted).map(([c, v]) => `${c} ${v}`).join("; ") || null,
    ]),
  );
  await audit({ actorId: user.id, action: "report.export", entityType: "Report", entityId: "performance", after: { ...f } });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="performance-${f.period}-${day}.csv"`, "Cache-Control": "no-store" },
  });
}
