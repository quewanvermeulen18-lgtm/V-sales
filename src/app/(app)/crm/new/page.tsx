import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { assignableEmployees, campaignOptions } from "@/server/options";
import { createLeadAction } from "@/server/actions/leads";
import { ActionForm } from "@/components/forms/form";
import { LeadFields } from "@/components/crm/lead-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";

export const metadata: Metadata = { title: "New lead" };

export default async function NewLeadPage() {
  const user = await requirePagePermission("leads.manage");
  const canAssign = user.permissions.has("leads.assign");
  const [campaigns, owners] = await Promise.all([campaignOptions(user), canAssign ? assignableEmployees(user) : Promise.resolve(undefined)]);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        eyebrow={<Link href="/crm" className="hover:underline">CRM & Leads</Link>}
        title="New lead"
        description={canAssign ? "Duplicates are checked by email and phone across the whole agency." : "The lead will be assigned to you. Duplicates are checked by email and phone across the whole agency."}
      />
      <Card>
        <CardBody>
          <ActionForm action={createLeadAction} submitLabel="Create lead" pendingLabel="Creating…">
            <LeadFields campaigns={campaigns} owners={owners} d={{ ownerId: user.employeeId }} />
          </ActionForm>
        </CardBody>
      </Card>
    </div>
  );
}
