"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Briefcase,
  Building2,
  Calculator,
  CalendarClock,
  ChevronsLeft,
  ChevronsRight,
  Contact,
  Crown,
  Handshake,
  Kanban,
  Landmark,
  LayoutDashboard,
  Megaphone,
  Menu,
  ScrollText,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Workflow,
  KeyRound,
  Bug,
  X,
  type LucideIcon,
} from "lucide-react";
import type { NavSection } from "@/lib/navigation";
import { cn } from "@/components/ui/cn";

const ICONS: Record<string, LucideIcon> = {
  Briefcase,
  Building2,
  Calculator,
  CalendarClock,
  Handshake,
  Kanban,
  Target,
  Contact,
  Crown,
  Landmark,
  LayoutDashboard,
  Megaphone,
  ScrollText,
  ShieldCheck,
  TrendingUp,
  Users,
  Workflow,
  KeyRound,
  Bug,
};

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");
}

export function Sidebar({ sections }: { sections: NavSection[] }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setCollapsed(localStorage.getItem("vs-sidebar") === "collapsed");
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);

  const toggle = () => {
    setCollapsed((c) => {
      localStorage.setItem("vs-sidebar", c ? "expanded" : "collapsed");
      return !c;
    });
  };

  const nav = (compact: boolean) => (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main">
      {sections.map((section) => (
        <div key={section.title}>
          {!compact && (
            <div className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-subtle">
              {section.title}
            </div>
          )}
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const Icon = ICONS[item.icon] ?? LayoutDashboard;
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    title={compact ? item.label : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group flex h-9 items-center gap-3 rounded-md px-2 text-sm transition-colors",
                      active ? "bg-accent-soft text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
                      compact && "justify-center",
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", active && "text-accent")} />
                    {!compact && (
                      <>
                        <span className="truncate">{item.label}</span>
                        {item.code && <span className="ml-auto text-[10px] tabular-nums text-subtle">{item.code}</span>}
                      </>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  const brand = (compact: boolean) => (
    <div className={cn("flex h-14 items-center gap-2.5 border-b border-border px-4", compact && "justify-center px-0")}>
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-sm font-bold">V</div>
      {!compact && (
        <div className="leading-tight">
          <div className="text-sm font-semibold">V Sales</div>
          <div className="text-[10px] text-muted">Command Center</div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Mobile trigger (rendered into the top bar area) */}
      <button
        type="button"
        onClick={() => setMobileOpen(true)}
        className="fixed left-3 top-3 z-40 rounded-md p-2 text-muted hover:bg-surface-2 hover:text-fg lg:hidden"
        aria-label="Open navigation"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/70" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-border bg-surface">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-2 top-3 rounded-md p-1.5 text-muted hover:text-fg"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {brand(false)}
            {nav(false)}
          </aside>
        </div>
      )}

      {/* Desktop sidebar */}
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-150 lg:flex",
          collapsed ? "w-16" : "w-60",
        )}
      >
        {brand(collapsed)}
        {nav(collapsed)}
        <button
          type="button"
          onClick={toggle}
          className="flex h-10 items-center justify-center gap-2 border-t border-border text-xs text-subtle hover:text-fg"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : (<><ChevronsLeft className="h-4 w-4" /> Collapse</>)}
        </button>
      </aside>
    </>
  );
}
