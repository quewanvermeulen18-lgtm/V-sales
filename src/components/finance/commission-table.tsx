"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useActionState, useState } from "react";
import type { FormState } from "@/lib/forms";
import { commissionStepAction, voidCommissionAction } from "@/server/actions/finance";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface CommissionRowView {
  id: string;
  employee: string;
  party: string;
  dealId: string;
  deal: string;
  client: string;
  amount: string;
  basis: string;
  agreement: string;
  status: string;
  statusLabel: string;
  tone: Tone;
  trail: string;
  /** steps this user may take on this row right now (already checked on the server; re-checked on submit) */
  steps: string[];
  voidable: boolean;
}

/**
 * Commission list with bulk workflow actions. Checkboxes belong to the bulk
 * form through the `form` attribute, so each row can also carry its own
 * void form. Every action is re-checked on the server.
 */
export function CommissionTable({ rows, steps, empty }: { rows: CommissionRowView[]; steps: { step: string; label: string }[]; empty: ReactNode }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [state, action, pending] = useActionState<FormState, FormData>(async (prev, fd) => {
    const r = await commissionStepAction(prev, fd);
    if (r.ok) setSelected(new Set());
    return r;
  }, {});
  const [step, setStep] = useState(steps[0]?.step ?? "verify");
  const selectable = rows.filter((r) => r.steps.length);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allOn = selectable.length > 0 && selectable.every((r) => selected.has(r.id));
  const forStep = (st: string) => [...selected].filter((id) => rows.find((r) => r.id === id)?.steps.includes(st)).length;

  return (
    <div>
      {steps.length > 0 && (rows.length > 0 || state.message || state.error) && (
        <form id="bulk-commissions" action={action} className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
          <input type="hidden" name="step" value={step} />
          <span className="text-xs text-muted">{selected.size ? `${selected.size} selected` : "Select commissions to move them forward"}</span>
          <div className="ml-auto flex flex-wrap gap-2">
            {steps.map((s) => (
              <Button key={s.step} type="submit" size="sm" variant="secondary" disabled={pending || !forStep(s.step)} onClick={() => setStep(s.step)}>
                {s.label}{forStep(s.step) ? ` (${forStep(s.step)})` : ""}
              </Button>
            ))}
          </div>
          {state.error && <p role="alert" className="w-full text-sm text-danger">{state.error}</p>}
          {state.ok && state.message && <p role="status" className="w-full text-sm text-success">{state.message}</p>}
        </form>
      )}
      {rows.length === 0 ? (
        <div className="p-5">{empty}</div>
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
              {steps.length > 0 && (
                <th className="w-8 py-2 pl-5">
                  <input type="checkbox" aria-label="Select all" checked={allOn} disabled={!selectable.length} onChange={() => setSelected(allOn ? new Set() : new Set(selectable.map((r) => r.id)))} />
                </th>
              )}
              <th className="px-5 py-2 font-medium">Person</th>
              <th className="px-3 py-2 font-medium">Sale</th>
              <th className="px-3 py-2 text-right font-medium">Commission</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-5 py-2 font-medium">Trail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id} className="align-top hover:bg-surface-2">
                {steps.length > 0 && (
                  <td className="py-3 pl-5">
                    {r.steps.length > 0 && <input type="checkbox" form="bulk-commissions" name="ids" value={r.id} aria-label={`Select ${r.employee}, ${r.deal}`} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />}
                  </td>
                )}
                <td className="px-5 py-3">
                  <div className="font-medium">{r.employee}</div>
                  <div className="text-xs text-muted">{r.party}</div>
                </td>
                <td className="px-3 py-3 text-xs">
                  <Link href={`/deals/${r.dealId}`} className="hover:text-accent">{r.deal}</Link>
                  <div className="text-muted">{r.client}</div>
                </td>
                <td className="px-3 py-3 text-right">
                  <div className="tabular-nums">{r.amount}</div>
                  <div className="text-[11px] text-subtle">{r.basis}</div>
                </td>
                <td className="px-3 py-3"><Badge tone={r.tone}>{r.statusLabel}</Badge></td>
                <td className="px-5 py-3 text-xs text-muted">
                  <div>{r.agreement}</div>
                  {r.trail && <div className="text-subtle">{r.trail}</div>}
                  {r.voidable && <VoidForm id={r.id} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}

function VoidForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(voidCommissionAction, {});
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-danger/80 hover:text-danger">Void</summary>
      <form action={action} className="mt-2 flex gap-2">
        <input type="hidden" name="id" value={id} />
        <Input name="reason" placeholder="Reason" aria-label="Reason for voiding" className="h-8 w-48 text-xs" maxLength={500} />
        <Button type="submit" size="sm" variant="danger" disabled={pending}>{pending ? "Voiding…" : "Void"}</Button>
      </form>
      {(state.error || state.fieldErrors?.reason) && <p role="alert" className="mt-1 text-danger">{state.error ?? state.fieldErrors?.reason}</p>}
    </details>
  );
}
