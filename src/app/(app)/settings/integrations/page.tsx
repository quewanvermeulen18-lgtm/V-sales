import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { API_SCOPES, API_SCOPE_KEYS } from "@/lib/api-keys";
import { API_RATE_LIMIT } from "@/server/api-auth";
import { createApiKeyAction, revokeApiKeyAction } from "@/server/actions/automation";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Input, Select } from "@/components/ui/input";
import { ActionForm, Field } from "@/components/forms/form";

export const metadata: Metadata = { title: "Integrations" };

const ENDPOINTS = [
  { method: "POST", path: "/api/v1/leads", scope: "leads:write", what: "Create a lead. JSON: fullName, and email or phone; optional company, source, estimatedValue, currency, campaignId, notes. A duplicate email or phone returns 409 with the existing id unless allowDuplicate is true. New-lead automations run as usual." },
  { method: "GET", path: "/api/v1/leads", scope: "leads:read", what: "Leads, most recently updated first. Query: since (ISO date-time), status, limit (max 100), cursor." },
  { method: "GET", path: "/api/v1/deals", scope: "deals:read", what: "Sales, newest first. Query: since, status, limit, cursor." },
  { method: "GET", path: "/api/v1/summary", scope: "reports:read", what: "Agency figures for a period (today, week, month, quarter, year, all): leads, appointments, attended, no-shows, sales and cash received." },
] as const;

export default async function IntegrationsPage() {
  await requirePagePermission("integrations.manage");
  const keys = await db.apiKey.findMany({ orderBy: [{ revokedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }], take: 100, include: { createdBy: { select: { name: true } } } });
  const now = new Date();

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="System"
        title="Integrations"
        description="API keys let other tools send leads in or read your figures: website forms, ad platforms, Zapier or Make, a BI tool. Each key only gets the permissions you tick, can be revoked at any time, and every lead it creates is logged."
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <Card className="overflow-hidden">
          <CardHeader title="API keys" description="Only a fingerprint of each key is stored. A lost key can't be shown again: revoke it and create a new one." />
          {keys.length === 0 ? (
            <CardBody><Empty title="No API keys yet">Create one to connect a form or another tool.</Empty></CardBody>
          ) : (
            <ul className="divide-y divide-border">
              {keys.map((k) => {
                const expired = !!k.expiresAt && k.expiresAt <= now;
                const state = k.revokedAt ? "Revoked" : expired ? "Expired" : "Active";
                return (
                  <li key={k.id} className={`flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-start ${state !== "Active" ? "opacity-60" : ""}`}>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{k.name}</span>
                        <code className="font-mono text-xs text-muted">{k.prefix}…</code>
                        <Badge tone={state === "Active" ? "success" : "neutral"}>{state}</Badge>
                      </div>
                      <div className="flex flex-wrap gap-1">{k.scopes.map((s) => <Badge key={s}>{s}</Badge>)}</div>
                      <p className="text-xs text-subtle">
                        Created {formatDateTime(k.createdAt)}{k.createdBy ? ` by ${k.createdBy.name}` : ""} · {k.lastUsedAt ? `last used ${formatDateTime(k.lastUsedAt)}` : "never used"}
                        {k.expiresAt ? ` · ${expired ? "expired" : "expires"} ${formatDateTime(k.expiresAt)}` : ""}
                      </p>
                    </div>
                    {state === "Active" && (
                      <ActionForm action={revokeApiKeyAction} submitLabel="Revoke" pendingLabel="Revoking…" submitVariant="danger" inlineSubmit>
                        <input type="hidden" name="id" value={k.id} />
                      </ActionForm>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Create a key" />
          <CardBody>
            <ActionForm action={createApiKeyAction} submitLabel="Create key" pendingLabel="Creating…" resetOnSuccess>
              <Field name="name" label="Name" htmlFor="ak-name" hint="Where it's used, e.g. Website contact form"><Input id="ak-name" name="name" maxLength={80} /></Field>
              <Field name="scopes" label="Permissions" htmlFor="ak-scope-0">
                <div className="space-y-1.5">
                  {API_SCOPE_KEYS.map((s, i) => (
                    <label key={s} className="flex items-start gap-2 text-sm">
                      <input id={`ak-scope-${i}`} type="checkbox" name="scopes" value={s} defaultChecked={s === "leads:write"} className="mt-1 accent-accent" />
                      <span><code className="font-mono text-xs">{s}</code> <span className="text-muted">{API_SCOPES[s]}</span></span>
                    </label>
                  ))}
                </div>
              </Field>
              <Field name="expiresInDays" label="Expires" htmlFor="ak-exp">
                <Select id="ak-exp" name="expiresInDays" defaultValue="365">
                  <option value="30">In 30 days</option>
                  <option value="90">In 90 days</option>
                  <option value="365">In a year</option>
                  <option value="never">Never</option>
                </Select>
              </Field>
            </ActionForm>
          </CardBody>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader title="API reference" description={`Send the key as "Authorization: Bearer vsk_…". Limit: ${API_RATE_LIMIT} requests per minute per key. Responses are JSON; money is a string with 2 decimals plus its currency.`} />
        <ul className="divide-y divide-border">
          {ENDPOINTS.map((e) => (
            <li key={e.method + e.path} className="space-y-1 px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={e.method === "POST" ? "accent" : "neutral"}>{e.method}</Badge>
                <code className="break-all font-mono text-sm">{e.path}</code>
                <Badge>{e.scope}</Badge>
              </div>
              <p className="text-sm text-muted">{e.what}</p>
            </li>
          ))}
        </ul>
        <CardBody className="border-t border-border">
          <p className="mb-2 text-xs text-muted">Example: send a lead from a form</p>
          <pre className="overflow-x-auto rounded-md bg-surface-2 p-3 font-mono text-xs leading-relaxed">{`curl -X POST https://YOUR-DOMAIN/api/v1/leads \\
  -H "Authorization: Bearer vsk_..." \\
  -H "Content-Type: application/json" \\
  -d '{"fullName":"Jane Doe","email":"jane@example.com","source":"Website"}'`}</pre>
        </CardBody>
      </Card>
    </div>
  );
}
