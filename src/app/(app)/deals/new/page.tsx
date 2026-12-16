import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/guards";
import { clientAgreementTerms, creditableEmployees, leadForDeal } from "@/server/deals";
import { recordDealAction } from "@/server/actions/deals";
import { ActionForm } from "@/components/forms/form";
import { DealFields } from "@/components/deals/deal-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";

export const metadata: Metadata = { title: "Record a sale" };

export default async function NewDealPage({ searchParams }: { searchParams: Promise<{ lead?: string }> }) {
  const user = await requirePagePermission("deals.view", "deals.manage");
  const { lead: leadId } = await searchParams;
  if (!leadId) notFound();
  const found = await leadForDeal(user, leadId.slice(0, 40));
  if (!found) notFound();
  const { lead } = found;
  const existing = lead.opportunity?.deal;
  const [people, terms] = await Promise.all([creditableEmployees(user, lead.id), lead.campaign ? clientAgreementTerms(lead.campaign.client.id) : Promise.resolve(null)]);
  const blocked = existing ? "already" : lead.status === "LOST" ? "lost" : !lead.campaign ? "nocampaign" : null;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        eyebrow={<Link href={`/crm/${lead.id}`} className="hover:underline">{lead.fullName}</Link>}
        title="Record a sale"
        description={lead.campaign ? `For ${lead.campaign.client.companyName} · ${lead.campaign.name}. The sale starts as pending until a manager confirms it.` : undefined}
      />
      <Card>
        <CardBody>
          {blocked === "already" ? (
            <Empty title="A sale is already recorded for this lead"><Link href={`/deals/${existing!.id}`} className="text-accent">Open the sale</Link></Empty>
          ) : blocked === "lost" ? (
            <Empty title="This lead is marked lost">Move it back to an open stage before recording a sale.</Empty>
          ) : blocked === "nocampaign" ? (
            <Empty title="This lead has no campaign">Link it to a campaign first so the sale is credited to the right client.</Empty>
          ) : (
            <ActionForm action={recordDealAction} submitLabel="Record sale">
              <input type="hidden" name="leadId" value={lead.id} />
              <DealFields
                people={people}
                terms={terms}
                d={{
                  title: lead.company ? `${lead.company} · ${lead.campaign!.name}` : lead.campaign!.name,
                  dealValue: lead.estimatedValue === null ? null : Number(lead.estimatedValue),
                  currency: lead.currency,
                  closedAt: new Date().toISOString().slice(0, 10),
                  setterId: people.some((p) => p.value === found.suggestedSetterId) ? found.suggestedSetterId : null,
                  closerId: people.some((p) => p.value === found.suggestedCloserId) ? found.suggestedCloserId : null,
                }}
              />
            </ActionForm>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
