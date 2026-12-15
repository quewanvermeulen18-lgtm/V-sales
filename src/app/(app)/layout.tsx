import { requireUser } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { navigationFor } from "@/lib/navigation";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const unread = await db.notification.count({ where: { userId: user.id, readAt: null } });

  return (
    <div className="flex min-h-screen">
      <Sidebar sections={navigationFor(user.permissions)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar name={user.name} roleName={user.roleName} unread={unread} />
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
