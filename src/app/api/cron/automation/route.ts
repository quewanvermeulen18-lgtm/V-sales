import { db } from "@/lib/db";
import { secretEquals } from "@/lib/api-keys";
import { runScheduledAutomations } from "@/server/automation/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Scheduler entry point. Call every 15 minutes with
 * "Authorization: Bearer $CRON_SECRET" (Vercel Cron sends this header itself;
 * the repo's GitHub Actions workflow is a free alternative).
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return Response.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  const auth = request.headers.get("authorization");
  if (!secretEquals(auth?.startsWith("Bearer ") ? auth.slice(7) : null, secret)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const report = await runScheduledAutomations();
  await db.setting.upsert({ where: { key: "automation.lastScheduledRun" }, create: { key: "automation.lastScheduledRun", value: report as object }, update: { value: report as object } });
  return Response.json(report, { headers: { "Cache-Control": "no-store" } });
}
