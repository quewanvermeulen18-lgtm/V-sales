import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { allEmployeeOptions } from "@/server/options";
import { createClientAction } from "@/server/actions/clients";
import { ActionForm } from "@/components/forms/form";
import { ClientFields } from "@/components/clients/client-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";

export const metadata: Metadata = { title: "New client" };

export default async function NewClientPage() {
  await requirePagePermission("clients.view", "clients.manage");
  const managers = await allEmployeeOptions();
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader eyebrow={<Link href="/clients" className="hover:underline">Clients</Link>} title="New client" description="Add contacts, contracts and commission terms on the next screen." />
      <Card>
        <CardBody>
          <ActionForm action={createClientAction} submitLabel="Create client">
            <ClientFields managers={managers} />
          </ActionForm>
        </CardBody>
      </Card>
    </div>
  );
}
