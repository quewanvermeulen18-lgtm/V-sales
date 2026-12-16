import "server-only";
import type { LeadStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { leadWhere } from "@/lib/rbac/scope-rules";
import { LEAD_STATUSES } from "@/lib/leads";
import { baseCurrency } from "@/server/dashboard";
import { formatMoney } from "@/lib/format";

export const BOARD_COLUMN_LIMIT = 50;
/** Won/lost columns only show leads closed in the last N days, so the board stays about open work. */
export const CLOSED_WINDOW_DAYS = 30;

export interface BoardFilters {
  campaignId?: string;
  /** "me" or an employee id */
  owner?: string;
}

/** Leads grouped by pipeline stage, scoped to what the user can see. */
export async function getPipelineBoard(user: SessionUser, f: BoardFilters) {
  const ctx = await getScopeContext(user);
  const base = baseCurrency();
  const filters: Prisma.LeadWhereInput[] = [leadWhere(ctx)];
  if (f.campaignId) filters.push({ campaignId: f.campaignId });
  if (f.owner === "me") filters.push({ ownerId: user.employeeId ?? "__none__" });
  else if (f.owner) filters.push({ ownerId: f.owner });
  const since = new Date(Date.now() - CLOSED_WINDOW_DAYS * 86_400_000);

  const columns = await Promise.all(
    LEAD_STATUSES.map(async (status) => {
      const where: Prisma.LeadWhereInput = { AND: [...filters, { status }, status === "WON" || status === "LOST" ? { statusChangedAt: { gte: since } } : {}] };
      const [count, value, leads] = await Promise.all([
        db.lead.count({ where }),
        db.lead.aggregate({ where: { AND: [where, { currency: base }] }, _sum: { estimatedValue: true } }),
        db.lead.findMany({
          where,
          orderBy: [{ statusChangedAt: "desc" }, { id: "desc" }],
          take: BOARD_COLUMN_LIMIT,
          select: {
            id: true,
            fullName: true,
            company: true,
            estimatedValue: true,
            currency: true,
            followUpAt: true,
            owner: { select: { firstName: true, lastName: true } },
            campaign: { select: { name: true } },
          },
        }),
      ]);
      return {
        status: status as LeadStatus,
        count,
        value: Number(value._sum.estimatedValue ?? 0),
        // Labels are formatted on the server so the client renders identical text (no Intl/ICU drift).
        valueLabel: value._sum.estimatedValue ? `${formatMoney(Number(value._sum.estimatedValue), base, true)} est.` : "No estimated value",
        leads: leads.map((l) => ({
          id: l.id,
          name: l.fullName,
          company: l.company,
          value: l.estimatedValue === null ? null : Number(l.estimatedValue),
          valueLabel: l.estimatedValue === null ? null : formatMoney(Number(l.estimatedValue), l.currency, true),
          currency: l.currency,
          owner: l.owner ? `${l.owner.firstName} ${l.owner.lastName}`.trim() : null,
          campaign: l.campaign?.name ?? null,
          overdue: !!l.followUpAt && l.followUpAt <= new Date() && status !== "WON" && status !== "LOST",
        })),
      };
    }),
  );
  return { currency: base, columns };
}

export type PipelineBoard = Awaited<ReturnType<typeof getPipelineBoard>>;
export type BoardCard = PipelineBoard["columns"][number]["leads"][number];
