import type { ReactNode } from "react";
import { cn } from "./cn";

export function Stat({
  label,
  value,
  hint,
  tone,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "success" | "danger" | "warning";
  className?: string;
}) {
  return (
    <div className={cn("rounded-xl border border-border bg-surface px-4 py-3.5", className)}>
      <div className="text-xs font-medium text-muted">{label}</div>
      <div
        className={cn(
          "mt-1.5 text-xl font-semibold tracking-tight tabular-nums",
          tone === "success" && "text-success",
          tone === "danger" && "text-danger",
          tone === "warning" && "text-warning",
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-1 text-[11px] text-subtle">{hint}</div>}
    </div>
  );
}
