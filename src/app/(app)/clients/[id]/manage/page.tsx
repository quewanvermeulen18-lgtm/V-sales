import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { getScopeContext } from "@/lib/rbac/scope";
import { clientWhere } from "@/lib/rbac/scope-rules";
import { dateInput } from "@/lib/forms";
import { CONTRACT_STATUS_TONE } from "@/lib/status-tones";
import { allEmployeeOptions } from "@/server/options";
import {
  createClientAgreementAction,
  removeContactAction,
  saveContactAction,
  saveContractAction,
  setAgreementActiveAction,
  updateClientAction,
} from "@/server/actions/clients";
import { ActionForm, Field } from "@/components/forms/form";
import { ClientFields } from "@/components/clients/client-fields";
import { AgreementFields } from "@/components/clients/agreement-fields";
import { LogoUpload } from "@/components/clients/logo-upload";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";

export const metadata: Metadata = { title: "Manage client" };

const fmtDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "—");

export default async function ManageClientPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePagePermission("clients.view", "clients.manage");
  const { id } = await params;
  if (!/^[a-z0-9]{10,40}$/i.test(id)) notFound();
  const ctx = await getScopeContext(user);
  const client = await db.client.findFirst({
    where: { AND: [clientWhere(ctx), { id }] },
    omit: { logo: true },
    include: {
      contacts: { orderBy: [{ isPrimary: "desc" }, { name: "asc" }] },
      contracts: { orderBy: { startDate: "desc" } },
      commissionAgreements: { where: { party: "CLIENT" }, orderBy: [{ isActive: "desc" }, { effectiveFrom: "desc" }], include: { tiers: { orderBy: { minAmount: "asc" } }, contract: { select: { title: true } } } },
    },
  });
  if (!client) notFound();
  const managers = await allEmployeeOptions();
  const canAgreements = user.permissions.has("finance.manage");
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href={`/clients/${client.id}`} className="hover:underline">{client.companyName}</Link>}
        title="Manage client"
        description="Profile, contacts, contracts and commission terms. Every change is recorded in the audit log."
      />

      <Card>
        <CardHeader title="Profile picture" description="Shown on the client's card. Use their logo or the owner's photo." />
        <CardBody>
          <LogoUpload clientId={client.id} name={client.companyName} current={client.logoMimeType && client.logoUpdatedAt ? `/api/clients/${client.id}/logo?v=${client.logoUpdatedAt.getTime()}` : null} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Profile" />
        <CardBody>
          <ActionForm action={updateClientAction} submitLabel="Save profile">
            <input type="hidden" name="id" value={client.id} />
            <ClientFields d={client} managers={managers} />
          </ActionForm>
        </CardBody>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader title="Contacts" description="The primary contact is shown first." />
          <ul className="divide-y divide-border">
            {client.contacts.map((c) => (
              <li key={c.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{c.name}</span>
                  {c.isPrimary && <Badge tone="accent">primary</Badge>}
                  <span className="text-xs text-muted">{[c.title, c.email, c.phone].filter(Boolean).join(" · ")}</span>
                </div>
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-accent">Edit</summary>
                  <div className="mt-3 space-y-3">
                    <ActionForm action={saveContactAction} submitLabel="Save contact">
                      <input type="hidden" name="clientId" value={client.id} />
                      <input type="hidden" name="contactId" value={c.id} />
                      <ContactFields p={`c-${c.id}-`} d={c} />
                    </ActionForm>
                    <ActionForm action={removeContactAction} submitLabel="Remove contact" submitVariant="danger" inlineSubmit>
                      <input type="hidden" name="clientId" value={client.id} />
                      <input type="hidden" name="contactId" value={c.id} />
                    </ActionForm>
                  </div>
                </details>
              </li>
            ))}
            {client.contacts.length === 0 && <li className="px-5 py-3 text-xs text-muted">No contacts yet.</li>}
          </ul>
          <div className="border-t border-border p-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-subtle">Add contact</p>
            <ActionForm action={saveContactAction} submitLabel="Add contact" resetOnSuccess>
              <input type="hidden" name="clientId" value={client.id} />
              <ContactFields p="new-contact-" />
            </ActionForm>
          </div>
        </Card>

        <Card>
          <CardHeader title="Contracts" />
          <ul className="divide-y divide-border">
            {client.contracts.map((c) => (
              <li key={c.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{c.title}</span>
                  <Badge tone={CONTRACT_STATUS_TONE[c.status]}>{c.status.toLowerCase()}</Badge>
                  <span className="text-xs text-muted">{fmtDate(c.startDate)} → {c.endDate ? fmtDate(c.endDate) : "open"}</span>
                  {c.documentUrl && <a href={c.documentUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-accent">Document</a>}
                </div>
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-accent">Edit</summary>
                  <div className="mt-3">
                    <ActionForm action={saveContractAction} submitLabel="Save contract">
                      <input type="hidden" name="clientId" value={client.id} />
                      <input type="hidden" name="contractId" value={c.id} />
                      <ContractFields p={`k-${c.id}-`} d={c} />
                    </ActionForm>
                  </div>
                </details>
              </li>
            ))}
            {client.contracts.length === 0 && <li className="px-5 py-3 text-xs text-muted">No contracts yet.</li>}
          </ul>
          <div className="border-t border-border p-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-subtle">Add contract</p>
            <ActionForm action={saveContractAction} submitLabel="Add contract" resetOnSuccess>
              <input type="hidden" name="clientId" value={client.id} />
              <ContractFields p="new-contract-" d={{ startDate: new Date(), status: "DRAFT" }} />
            </ActionForm>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Fee and commission agreements"
          description="What this client pays the agency: commission per sale, plus an optional monthly fee and fee per meeting held. Terms cannot be edited after creation so past commissions stay reproducible: end an agreement and add a new one to change terms."
        />
        <ul className="divide-y divide-border">
          {client.commissionAgreements.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{a.name}</span>
                  <Badge tone={a.isActive ? "success" : "neutral"}>{a.isActive ? "active" : "ended"}</Badge>
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {a.type === "PERCENTAGE" && `${Number(a.percentageRate)}% of ${a.basis === "DEAL_VALUE" ? "sale value" : "agency revenue"}`}
                  {a.type === "FIXED" && `${a.currency} ${Number(a.fixedAmount).toLocaleString("en-US")} per sale`}
                  {a.type === "TIERED" && `Tiered on ${a.basis === "DEAL_VALUE" ? "sale value" : "agency revenue"}: ${a.tiers.map((t) => `${Number(t.minAmount).toLocaleString("en-US")}${t.maxAmount !== null ? `–${Number(t.maxAmount).toLocaleString("en-US")}` : "+"} @ ${Number(t.rate)}%`).join(", ")}`}
                  {a.monthlyFee !== null && ` + ${a.currency} ${Number(a.monthlyFee).toLocaleString("en-US")} a month`}
                  {a.meetingFee !== null && ` + ${a.currency} ${Number(a.meetingFee).toLocaleString("en-US")} per meeting held`}
                  {" · "}{a.currency} · {fmtDate(a.effectiveFrom)} → {a.effectiveTo ? fmtDate(a.effectiveTo) : "open"}
                  {a.contract && ` · ${a.contract.title}`}
                </p>
              </div>
              {canAgreements && (a.isActive || (a.monthlyFee === null && a.meetingFee === null)) && (
                <ActionForm action={setAgreementActiveAction} submitLabel={a.isActive ? "End agreement" : "Reactivate"} submitVariant="secondary" inlineSubmit>
                  <input type="hidden" name="clientId" value={client.id} />
                  <input type="hidden" name="agreementId" value={a.id} />
                  <input type="hidden" name="active" value={a.isActive ? "false" : "true"} />
                </ActionForm>
              )}
            </li>
          ))}
          {client.commissionAgreements.length === 0 && <li className="px-5 py-3 text-xs text-muted">No commission agreements yet.</li>}
        </ul>
        {canAgreements ? (
          <div className="border-t border-border p-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-subtle">Add agreement</p>
            <ActionForm action={createClientAgreementAction} submitLabel="Add agreement" resetOnSuccess>
              <input type="hidden" name="clientId" value={client.id} />
              <AgreementFields contracts={client.contracts.map((c) => ({ value: c.id, label: c.title }))} currency={client.currency} today={today} fees />
            </ActionForm>
          </div>
        ) : (
          <p className="border-t border-border px-5 py-3 text-xs text-muted">Only users with finance access can add or end commission agreements.</p>
        )}
      </Card>
    </div>
  );
}

function ContactFields({ p, d }: { p: string; d?: { name: string; title: string | null; email: string | null; phone: string | null; isPrimary: boolean } }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="name" label="Name" htmlFor={`${p}name`}><Input id={`${p}name`} name="name" defaultValue={d?.name ?? ""} maxLength={120} required /></Field>
        <Field name="title" label="Job title" htmlFor={`${p}title`}><Input id={`${p}title`} name="title" defaultValue={d?.title ?? ""} maxLength={120} /></Field>
        <Field name="email" label="Email" htmlFor={`${p}email`}><Input id={`${p}email`} name="email" type="email" defaultValue={d?.email ?? ""} maxLength={254} /></Field>
        <Field name="phone" label="Phone" htmlFor={`${p}phone`}><Input id={`${p}phone`} name="phone" type="tel" defaultValue={d?.phone ?? ""} maxLength={40} /></Field>
      </div>
      <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="isPrimary" defaultChecked={d?.isPrimary} className="accent-accent" /> Primary contact</label>
    </>
  );
}

function ContractFields({ p, d }: { p: string; d?: { title?: string; status?: string; startDate?: Date; endDate?: Date | null; documentUrl?: string | null; terms?: string | null } }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="title" label="Title" htmlFor={`${p}title`}><Input id={`${p}title`} name="title" defaultValue={d?.title ?? ""} maxLength={160} required /></Field>
        <Field name="status" label="Status" htmlFor={`${p}status`}>
          <Select id={`${p}status`} name="status" defaultValue={d?.status ?? "DRAFT"}>
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
            <option value="EXPIRED">Expired</option>
            <option value="TERMINATED">Terminated</option>
          </Select>
        </Field>
        <Field name="startDate" label="Start date" htmlFor={`${p}start`}><Input id={`${p}start`} name="startDate" type="date" defaultValue={dateInput(d?.startDate)} required /></Field>
        <Field name="endDate" label="End date" htmlFor={`${p}end`}><Input id={`${p}end`} name="endDate" type="date" defaultValue={dateInput(d?.endDate)} /></Field>
      </div>
      <Field name="documentUrl" label="Document link" htmlFor={`${p}doc`} hint="Link to the signed contract (Drive, Dropbox, DocuSign…)."><Input id={`${p}doc`} name="documentUrl" type="url" placeholder="https://" defaultValue={d?.documentUrl ?? ""} maxLength={500} /></Field>
      <Field name="terms" label="Key terms" htmlFor={`${p}terms`}><Textarea id={`${p}terms`} name="terms" defaultValue={d?.terms ?? ""} maxLength={10000} className="min-h-14" /></Field>
    </>
  );
}
