import Link from "next/link";
import { Bell, LogOut } from "lucide-react";
import { logoutAction } from "@/server/actions/auth";
import { initials } from "@/lib/format";

export function Topbar({ name, roleName, unread }: { name: string; roleName: string; unread: number }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-end gap-2 border-b border-border bg-bg/90 px-4 backdrop-blur lg:px-8">
      <Link
        href="/notifications"
        className="relative rounded-md p-2 text-muted hover:bg-surface-2 hover:text-fg"
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[9px] font-semibold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Link>
      <div className="mx-1 h-6 w-px bg-border" />
      <Link href="/account" className="flex items-center gap-2.5 rounded-md px-1 py-0.5 hover:bg-surface-2" title="Your account">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-3 text-xs font-semibold">
          {initials(name)}
        </div>
        <div className="hidden leading-tight sm:block">
          <div className="text-sm font-medium">{name}</div>
          <div className="text-[11px] text-muted">{roleName}</div>
        </div>
      </Link>
      <form action={logoutAction}>
        <button type="submit" className="rounded-md p-2 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Sign out" title="Sign out">
          <LogOut className="h-4 w-4" />
        </button>
      </form>
    </header>
  );
}
