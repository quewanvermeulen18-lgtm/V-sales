"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlarmClock, GripVertical } from "lucide-react";
import type { FormState } from "@/lib/forms";
import { LEAD_STATUS_LABELS, type LeadStatusKey } from "@/lib/leads";
import { cn } from "@/components/ui/cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Card {
  id: string;
  name: string;
  company: string | null;
  value: number | null;
  valueLabel: string | null;
  currency: string;
  owner: string | null;
  campaign: string | null;
  overdue: boolean;
}
interface Column {
  status: LeadStatusKey;
  count: number;
  value: number;
  valueLabel: string;
  leads: Card[];
}

const ACCENT: Record<LeadStatusKey, string> = {
  NEW: "bg-subtle",
  CONTACTED: "bg-accent",
  QUALIFIED: "bg-accent",
  APPOINTMENT_BOOKED: "bg-warning",
  APPOINTMENT_ATTENDED: "bg-warning",
  NEGOTIATION: "bg-warning",
  WON: "bg-success",
  LOST: "bg-danger",
};

/**
 * Kanban board. Cards move by drag and drop, or with the "Move to" menu on
 * each card (keyboard, touch and screen-reader friendly). Every move goes
 * through the same server action as the lead page, so permissions, scope,
 * history and audit are enforced on the server.
 */
export function PipelineBoard({
  columns: initial,
  canMove,
  canRecordDeal,
  closedWindowDays,
  moveAction,
}: {
  columns: Column[];
  canMove: boolean;
  canRecordDeal: boolean;
  closedWindowDays: number;
  moveAction: (prev: FormState, data: FormData) => Promise<FormState>;
}) {
  const router = useRouter();
  const [columns, setColumns] = useState(initial);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<LeadStatusKey | null>(null);
  const [lostFor, setLostFor] = useState<Card | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<{ tone: "error" | "ok"; text: string } | null>(null);
  const [pending, start] = useTransition();

  // Resync after a server refresh.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setColumns(initial);
  }

  const find = (id: string) => columns.find((c) => c.leads.some((l) => l.id === id));

  function move(card: Card, to: LeadStatusKey, lostReason?: string) {
    const from = find(card.id);
    if (!from || from.status === to) return;
    if (to === "WON" && canRecordDeal) {
      router.push(`/deals/new?lead=${card.id}`);
      return;
    }
    if (to === "LOST" && !lostReason) {
      setLostFor(card);
      setReason("");
      return;
    }
    const snapshot = columns;
    setColumns((cols) =>
      cols.map((c) =>
        c.status === from.status
          ? { ...c, count: c.count - 1, leads: c.leads.filter((l) => l.id !== card.id) }
          : c.status === to
            ? { ...c, count: c.count + 1, leads: [card, ...c.leads] }
            : c,
      ),
    );
    setMessage(null);
    start(async () => {
      const fd = new FormData();
      fd.set("id", card.id);
      fd.set("status", to);
      if (lostReason) fd.set("lostReason", lostReason);
      const r = await moveAction({}, fd);
      if (!r.ok) {
        setColumns(snapshot);
        setMessage({ tone: "error", text: r.error ?? Object.values(r.fieldErrors ?? {})[0] ?? "Could not move the lead." });
      } else {
        setMessage({ tone: "ok", text: `${card.name} moved to ${LEAD_STATUS_LABELS[to]}.` });
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-3">
      <p role="status" aria-live="polite" className={cn("min-h-5 text-sm", message?.tone === "error" ? "text-danger" : "text-success")}>{message?.text}</p>

      {lostFor && (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border border-danger/40 bg-danger-soft/40 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reason.trim()) return;
            const c = lostFor;
            setLostFor(null);
            move(c, "LOST", reason.trim());
          }}
        >
          <label className="min-w-0 flex-1 text-sm">
            <span className="mb-1 block text-xs text-muted">Why was {lostFor.name} lost?</span>
            <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required placeholder="e.g. went with a competitor" />
          </label>
          <Button type="submit" variant="danger" size="sm" disabled={!reason.trim()}>Mark lost</Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => setLostFor(null)}>Cancel</Button>
        </form>
      )}

      <div className={cn("flex gap-3 overflow-x-auto pb-3", pending && "opacity-80")}>
        {columns.map((col) => (
          <section
            key={col.status}
            aria-label={`${LEAD_STATUS_LABELS[col.status]}: ${col.count} leads`}
            onDragOver={(e) => {
              if (!canMove || !dragId) return;
              e.preventDefault();
              setOver(col.status);
            }}
            onDragLeave={() => setOver((o) => (o === col.status ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const id = dragId ?? e.dataTransfer.getData("text/plain");
              setDragId(null);
              const card = find(id)?.leads.find((l) => l.id === id);
              if (card) move(card, col.status);
            }}
            className={cn("flex w-64 shrink-0 flex-col rounded-xl border bg-surface", over === col.status ? "border-accent" : "border-border")}
          >
            <header className="border-b border-border px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span className={cn("h-2 w-2 rounded-full", ACCENT[col.status])} aria-hidden />
                <h2 className="text-xs font-semibold">{LEAD_STATUS_LABELS[col.status]}</h2>
                <span className="ml-auto text-xs tabular-nums text-muted">{col.count}</span>
              </div>
              <div className="mt-0.5 text-[11px] tabular-nums text-subtle">
                {col.valueLabel}
                {(col.status === "WON" || col.status === "LOST") && ` · last ${closedWindowDays} days`}
              </div>
            </header>
            <ol className="flex max-h-[65vh] min-h-24 flex-col gap-2 overflow-y-auto p-2">
              {col.leads.map((l) => (
                <li
                  key={l.id}
                  draggable={canMove}
                  onDragStart={(e) => {
                    setDragId(l.id);
                    e.dataTransfer.setData("text/plain", l.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOver(null);
                  }}
                  className={cn("rounded-lg border border-border bg-surface-2 p-2.5 text-xs", canMove && "cursor-grab active:cursor-grabbing", dragId === l.id && "opacity-50")}
                >
                  <div className="flex items-start gap-1">
                    {canMove && <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-subtle" aria-hidden />}
                    <Link href={`/crm/${l.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:text-accent">{l.name}</Link>
                    {l.overdue && <AlarmClock className="h-3.5 w-3.5 shrink-0 text-warning" aria-label="Follow-up overdue" />}
                  </div>
                  <div className="mt-0.5 truncate text-muted">{[l.company, l.campaign].filter(Boolean).join(" · ") || "—"}</div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <span className="tabular-nums">{l.valueLabel ?? <span className="text-subtle">No value</span>}</span>
                    <span className="ml-auto truncate text-subtle">{l.owner ?? "Unassigned"}</span>
                  </div>
                  {canMove && (
                    <select
                      aria-label={`Move ${l.name} to`}
                      value=""
                      onChange={(e) => e.target.value && move(l, e.target.value as LeadStatusKey)}
                      className="mt-2 h-7 w-full rounded-md border border-border bg-surface px-1.5 text-[11px] text-muted"
                    >
                      <option value="">Move to…</option>
                      {columns.filter((c) => c.status !== col.status).map((c) => (
                        <option key={c.status} value={c.status}>{LEAD_STATUS_LABELS[c.status]}{c.status === "WON" && canRecordDeal ? " (record sale)" : ""}</option>
                      ))}
                    </select>
                  )}
                </li>
              ))}
              {col.count > col.leads.length && (
                <li className="px-1 text-[11px] text-subtle">
                  <Link href={`/crm?status=${col.status}`} className="hover:text-accent">+{col.count - col.leads.length} more in the CRM</Link>
                </li>
              )}
              {col.count === 0 && <li className="px-1 py-4 text-center text-[11px] text-subtle">No leads</li>}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
}
