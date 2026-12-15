"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { PERIODS, type Period } from "@/lib/dates";
import { cn } from "@/components/ui/cn";

export function PeriodPicker({ value }: { value: Period }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();

  return (
    <div
      role="radiogroup"
      aria-label="Reporting period"
      className={cn("inline-flex max-w-full overflow-x-auto whitespace-nowrap rounded-lg border border-border bg-surface p-0.5", pending && "opacity-70")}
    >
      {PERIODS.map((p) => (
        <button
          key={p.value}
          role="radio"
          aria-checked={p.value === value}
          onClick={() =>
            start(() => {
              const next = new URLSearchParams(params);
              next.set("period", p.value);
              router.push(`${pathname}?${next.toString()}`);
            })
          }
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            p.value === value ? "bg-surface-3 text-fg" : "text-muted hover:text-fg",
          )}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}
