import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { assignableEmployees, campaignOptions } from "@/server/options";
import { ImportForm } from "@/components/crm/import-form";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Import leads" };

export default async function ImportPage() {
  const user = await requirePagePermission("leads.import", "leads.manage");
  const canAssign = user.permissions.has("leads.assign");
  const [campaigns, owners] = await Promise.all([campaignOptions(user), canAssign ? assignableEmployees(user) : Promise.resolve(undefined)]);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader eyebrow={<Link href="/crm" className="hover:underline">CRM & Leads</Link>} title="Import leads from CSV" description="Leads that match an existing lead by email or phone are skipped, never merged or overwritten." />
      <Card>
        <CardBody>
          <ImportForm owners={owners} campaigns={campaigns} defaultOwner={canAssign ? null : user.employeeId} baseCurrency={process.env.BASE_CURRENCY || "USD"} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="File format" description="The first row must be a header. Column names are matched loosely; unknown columns are ignored." />
        <CardBody className="space-y-3 text-sm">
          <ul className="grid gap-1 text-xs text-muted sm:grid-cols-2">
            <li><span className="font-medium text-fg">Name</span> (required): name, full name, contact</li>
            <li><span className="font-medium text-fg">Email</span>: email, e-mail</li>
            <li><span className="font-medium text-fg">Phone</span>: phone, mobile, cell, whatsapp</li>
            <li><span className="font-medium text-fg">Company</span>: company, business, organisation</li>
            <li><span className="font-medium text-fg">Source</span>: source, lead source</li>
            <li><span className="font-medium text-fg">Value</span>: value, estimated value, deal value</li>
            <li><span className="font-medium text-fg">Notes</span>: notes, comments</li>
          </ul>
          <pre className="overflow-x-auto rounded-md bg-surface-2 p-3 text-xs text-muted">{`Name,Email,Phone,Company,Source,Value
Jane Smith,jane@acme.com,+27 82 555 0101,Acme,LinkedIn,25000
"Doe, John",john@example.com,+44 7700 900123,Example Ltd,Referral,`}</pre>
        </CardBody>
      </Card>
    </div>
  );
}
