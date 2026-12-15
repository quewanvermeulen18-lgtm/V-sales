"use client";

import { useActionState } from "react";
import { importLeadsAction, type ImportResult } from "@/server/actions/leads";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import type { Option } from "@/server/options";

export function ImportForm({ owners, campaigns, defaultOwner, baseCurrency }: { owners?: Option[]; campaigns: Option[]; defaultOwner: string | null; baseCurrency: string }) {
  const [state, action, pending] = useActionState<ImportResult, FormData>(importLeadsAction, {});
  const fe = state.fieldErrors ?? {};
  const s = state.summary;
  return (
    <div className="space-y-5">
      <form action={action} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="file">CSV file</Label>
          <Input id="file" name="file" type="file" accept=".csv,text/csv" required className="py-1.5" />
          {fe.file ? <p className="text-xs text-danger">{fe.file}</p> : <p className="text-[11px] text-subtle">Up to 2 MB and 5,000 rows.</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {owners && (
            <div className="space-y-1.5">
              <Label htmlFor="ownerId">Assign all to</Label>
              <Select id="ownerId" name="ownerId" defaultValue={defaultOwner ?? ""}>
                <option value="">Unassigned</option>
                {owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
              {fe.ownerId && <p className="text-xs text-danger">{fe.ownerId}</p>}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="campaignId">Campaign</Label>
            <Select id="campaignId" name="campaignId" defaultValue="">
              <option value="">No campaign</option>
              {campaigns.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
            {fe.campaignId && <p className="text-xs text-danger">{fe.campaignId}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="source">Default source</Label>
            <Input id="source" name="source" placeholder="Used when a row has no source" maxLength={80} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="currency">Currency of values</Label>
            <Input id="currency" name="currency" defaultValue={baseCurrency} maxLength={3} className="uppercase" />
            {fe.currency && <p className="text-xs text-danger">{fe.currency}</p>}
          </div>
        </div>
        {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
        <Button type="submit" disabled={pending}>{pending ? "Importing…" : "Import leads"}</Button>
      </form>

      {s && (
        <div role="status" className="space-y-3 rounded-lg border border-border bg-surface-2 p-4 text-sm">
          <p className="font-medium text-success">{state.message}</p>
          <p className="text-muted">
            {s.duplicates.length} duplicate{s.duplicates.length === 1 ? "" : "s"} skipped · {s.errors.length} row{s.errors.length === 1 ? "" : "s"} with errors
          </p>
          {s.duplicates.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs text-muted">Skipped duplicates</summary>
              <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs">
                {s.duplicates.map((d) => (
                  <li key={d.line}>Row {d.line}: {d.name} (same {d.by} as {d.inFile ? "an earlier row in this file" : "an existing lead"})</li>
                ))}
              </ul>
            </details>
          )}
          {s.errors.length > 0 && (
            <details open>
              <summary className="cursor-pointer text-xs text-muted">Rows not imported</summary>
              <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs text-danger">
                {s.errors.map((e) => <li key={e.line}>Row {e.line}: {e.message}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
