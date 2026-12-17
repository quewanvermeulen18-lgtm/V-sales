import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { getScopeContext } from "@/lib/rbac/scope";
import { clientWhere } from "@/lib/rbac/scope-rules";
import { formatMoney } from "@/lib/format";
import { dateInput } from "@/lib/forms";
import { invoiceableDeals } from "@/server/finance";
import { createInvoiceAction } from "@/server/actions/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { ActionForm } from "@/components/forms/form";
import { InvoiceFields } from "@/components/finance/invoice-fields";

export const metadata: Metadata = { title: "New invoice" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("finance.view", "finance.manage");
  const sp = await searchParams;
  const ctx = await getScopeContext(user);
  const [clients, deals] = await Promise.all([
    db.client.findMany({ where: clientWhere(ctx), select: { id: true, companyName: true, currency: true }, orderBy: { companyName: "asc" } }),
    invoiceableDeals(user),
  ]);
  const now = new Date();
  const initial = clients.some((c) => c.id === sp.client) ? sp.client : undefined;

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader eyebrow={<Link href="/finance/invoices" className="hover:underline">Invoices</Link>} title="New invoice" description="Invoice numbers run per year (INV-YYYY-0001). The agency revenue of a confirmed sale is filled in for you." />
      <Card>
        <CardBody>
          <ActionForm action={createInvoiceAction} submitLabel="Create invoice" pendingLabel="Creating…">
            <InvoiceFields
              clients={clients.map((c) => ({ value: c.id, label: c.companyName, currency: c.currency }))}
              deals={deals.map((d) => ({ id: d.id, clientId: d.clientId, label: `${d.title} · ${formatMoney(d.agencyRevenue, d.currency)} · ${dateFmt(d.closedAt)}`, amount: d.agencyRevenue.toFixed(2), currency: d.currency }))}
              today={dateInput(now)}
              due={dateInput(new Date(now.getTime() + 14 * 86_400_000))}
              initialClient={initial}
            />
          </ActionForm>
        </CardBody>
      </Card>
    </div>
  );
}
