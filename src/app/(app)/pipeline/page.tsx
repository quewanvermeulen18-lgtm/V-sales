import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatMoney, formatNumber } from "@/lib/format";
import { BOARD_COLUMN_LIMIT, CLOSED_WINDOW_DAYS, getPipelineBoard } from "@/server/pipeline";
import { assignableEmployees, campaignOptions } from "@/server/options";
import { changeLeadStatusAction } from "@/server/actions/leads";
import { PipelineBoard } from "@/components/pipeline/board";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Pipeline" };

export default async function PipelinePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("leads.view");
  const sp = await searchParams;
  const f = { campaignId: sp.campaign?.slice(0, 40) || undefined, owner: sp.owner?.slice(0, 40) || undefined };
  const [board, campaigns, owners] = await Promise.all([
    getPipelineBoard(user, f),
    campaignOptions(user),
    user.permissions.has("leads.assign") || user.scope === "ALL" ? assignableEmployees(user) : Promise.resolve([]),
  ]);
  const open = board.columns.filter((c) => c.status !== "WON" && c.status !== "LOST");
  const openCount = open.reduce((a, c) => a + c.count, 0);
  const openValue = open.reduce((a, c) => a + c.value, 0);

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Sales desk"
        title="Pipeline"
        description={`${formatNumber(openCount)} open leads worth ${formatMoney(openValue, board.currency, true)} (estimated, ${board.currency} only). Drag a card or use its menu to move it; moving to Won records a sale.`}
      />
      <form method="get" action="/pipeline" className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] lg:max-w-3xl">
        <Select name="campaign" defaultValue={f.campaignId ?? ""} aria-label="Campaign">
          <option value="">All campaigns</option>
          {campaigns.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Select name="owner" defaultValue={f.owner ?? ""} aria-label="Owner">
          <option value="">Any owner</option>
          {user.employeeId && <option value="me">Mine</option>}
          {owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <Button type="submit" variant="secondary">Apply</Button>
      </form>
      <PipelineBoard
        key={`${f.campaignId ?? ""}-${f.owner ?? ""}`}
        columns={board.columns}
        canMove={user.permissions.has("leads.manage")}
        canRecordDeal={user.permissions.has("deals.manage")}
        closedWindowDays={CLOSED_WINDOW_DAYS}
        moveAction={changeLeadStatusAction}
      />
      <p className="text-[11px] text-subtle">Each column shows up to {BOARD_COLUMN_LIMIT} most recently moved leads.</p>
    </div>
  );
}
