import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { formatMoney, formatNumber } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";

export const metadata: Metadata = { title: "Client Portal" };

/**
 * Client-facing view. Every query is pinned to the signed-in user's clientId,
 * so a client can never see another client's data.
 */
export default async function PortalPage() {
  const user = await requirePagePermission("portal.view");
  const clientId = user.clientId;
  if (!clientId) {
    return <Empty title="No client linked to this account">Ask your account manager to link your login to your company.</Empty>;
  }

  const [client, campaigns] = await Promise.all([
    db.client.findUniqueOrThrow({ where: { id: clientId }, select: { companyName: true, currency: true } }),
    db.campaign.findMany({
      where: { clientId },
      orderBy: { startDate: "desc" },
      select: { id: true, name: true, status: true, startDate: true, endDate: true, objective: true },
    }),
  ]);

  const stats = await Promise.all(
    campaigns.map(async (c) => {
      const [leads, qualified, appts, deals] = await Promise.all([
        db.lead.count({ where: { campaignId: c.id } }),
        db.lead.count({ where: { campaignId: c.id, status: { in: ["QUALIFIED", "APPOINTMENT_BOOKED", "APPOINTMENT_ATTENDED", "NEGOTIATION", "WON"] } } }),
        db.appointment.count({ where: { lead: { campaignId: c.id } } }),
        db.deal.aggregate({ where: { campaignId: c.id, clientId, status: { notIn: ["CANCELLED", "REFUNDED"] } }, _count: { _all: true }, _sum: { dealValue: true } }),
      ]);
      return { ...c, leads, qualified, appts, deals: deals._count._all, value: Number(deals._sum.dealValue ?? 0) };
    }),
  );
  const totals = stats.reduce(
    (a, s) => ({ leads: a.leads + s.leads, appts: a.appts + s.appts, deals: a.deals + s.deals, value: a.value + s.value }),
    { leads: 0, appts: 0, deals: 0, value: 0 },
  );

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Client portal" title={client.companyName} description="Results from your campaigns with V Sales, live from our system." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Leads generated" value={formatNumber(totals.leads)} />
        <Stat label="Appointments" value={formatNumber(totals.appts)} />
        <Stat label="Sales closed" value={formatNumber(totals.deals)} />
        <Stat label="Sales value" value={formatMoney(totals.value, client.currency, true)} />
      </div>
      <Card className="overflow-hidden">
        <CardHeader title="Campaigns" />
        {stats.length === 0 ? (
          <div className="p-5"><Empty title="No campaigns yet" /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Campaign</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Leads</th>
                  <th className="px-3 py-2 text-right font-medium">Qualified</th>
                  <th className="px-3 py-2 text-right font-medium">Appointments</th>
                  <th className="px-3 py-2 text-right font-medium">Sales</th>
                  <th className="px-5 py-2 text-right font-medium">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {stats.map((s) => (
                  <tr key={s.id}>
                    <td className="px-5 py-3">{s.name}</td>
                    <td className="px-3 py-3"><Badge tone={s.status === "ACTIVE" ? "success" : s.status === "PAUSED" ? "warning" : "neutral"}>{s.status.toLowerCase()}</Badge></td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(s.leads)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(s.qualified)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(s.appts)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(s.deals)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{formatMoney(s.value, client.currency, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
