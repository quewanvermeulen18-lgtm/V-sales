"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui/cn";

/** Sub-navigation of the Financial Centre; the server passes only the tabs the user may open. */
export function FinanceTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  const path = usePathname();
  const active = (href: string) => (href === "/finance" ? path === "/finance" : path === href || path.startsWith(`${href}/`));
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Financial Centre" className="-mt-1 mb-5 flex gap-1 overflow-x-auto border-b border-border">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={active(t.href) ? "page" : undefined}
          className={cn("-mb-px shrink-0 border-b-2 px-3 py-2 text-sm", active(t.href) ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
