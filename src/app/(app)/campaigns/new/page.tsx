import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { clientOptions } from "@/server/options";
import { createCampaignAction } from "@/server/actions/campaigns";
import { ActionForm } from "@/components/forms/form";
import { CampaignFields } from "@/components/campaigns/campaign-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";

export const metadata: Metadata = { title: "New campaign" };

export default async function NewCampaignPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const user = await requirePagePermission("campaigns.view", "campaigns.manage");
  const [clients, sp] = await Promise.all([clientOptions(user), searchParams]);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader eyebrow={<Link href="/campaigns" className="hover:underline">Campaigns</Link>} title="New campaign" description="Add the team on the next screen." />
      <Card>
        <CardBody>
          {clients.length === 0 ? (
            <Empty title="No clients available">A campaign belongs to a client. Ask an admin to add the client first.</Empty>
          ) : (
            <ActionForm action={createCampaignAction} submitLabel="Create campaign">
              <CampaignFields clients={clients} d={{ clientId: clients.some((c) => c.value === sp.client) ? sp.client : undefined, startDate: today, status: "ACTIVE" }} />
            </ActionForm>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
