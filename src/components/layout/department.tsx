import { CheckCircle2, Circle } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";

export interface DepartmentSpec {
  code: string;
  title: string;
  description: string;
  phase: number;
  /** what this department will contain; `ready` = already usable today */
  features: { label: string; ready?: boolean }[];
}

/**
 * Honest landing page for departments whose UI ships in a later phase:
 * it shows the live record counts that already exist in the database and the
 * planned feature list — no mock data and no dead buttons.
 */
export function DepartmentRoadmap({
  spec,
  stats,
}: {
  spec: DepartmentSpec;
  stats: { label: string; value: string | number }[];
}) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`Department ${spec.code}`}
        title={spec.title}
        description={spec.description}
        actions={<Badge tone="warning">Full module in Phase {spec.phase}</Badge>}
      />
      {stats.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {stats.map((s) => <Stat key={s.label} label={s.label} value={s.value} hint="Live from database" />)}
        </div>
      )}
      <Card>
        <CardHeader title="Module scope" description="Database tables for every item below already exist (Phase 1). Screens are delivered in the phase shown." />
        <ul className="grid gap-x-6 gap-y-2.5 p-5 text-sm sm:grid-cols-2">
          {spec.features.map((f) => (
            <li key={f.label} className="flex items-center gap-2">
              {f.ready ? <CheckCircle2 className="h-4 w-4 text-success" /> : <Circle className="h-4 w-4 text-subtle" />}
              <span className={f.ready ? "" : "text-muted"}>{f.label}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
