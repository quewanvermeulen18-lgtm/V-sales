import { isOwnerEmail } from "@/lib/owner";
import { ResetPasswordForm } from "./reset-password-form";
import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { ROLE_KEYS, ROLE_LABELS, type RoleKey } from "@/lib/rbac/permissions";
import { canAssignRole } from "@/lib/rbac/role-hierarchy";
import { formatDateTime } from "@/lib/format";
import { resetUserTwoFactorAction, setUserStatusAction } from "@/server/actions/users";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CreateUserForm } from "./create-user-form";

export const metadata: Metadata = { title: "Users & Access" };

export default async function UsersPage() {
  const actor = await requirePagePermission("users.manage");
  const [users, clients, roles] = await Promise.all([
    db.user.findMany({
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      include: { role: true, client: { select: { companyName: true } } },
      take: 500,
    }),
    db.client.findMany({ orderBy: { companyName: "asc" }, select: { id: true, companyName: true } }),
    db.role.findMany({ include: { _count: { select: { permissions: true } } } }),
  ]);
  const assignable = ROLE_KEYS.filter((r) => canAssignRole(actor.role, r));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="System"
        title="Users & Access"
        description="Create logins, assign roles and disable access. Permissions are enforced on the server for every page and action."
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2 overflow-hidden">
          <CardHeader title="Accounts" description={`${users.length} users`} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">User</th>
                  <th className="px-3 py-2 font-medium">Role</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Last sign-in</th>
                  <th className="px-5 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {users.map((u) => {
                  const manageable = u.id !== actor.id && !isOwnerEmail(u.email) && canAssignRole(actor.role, u.role.key as RoleKey);
                  return (
                    <tr key={u.id}>
                      <td className="px-5 py-3">
                        <div className="font-medium">{u.name}</div>
                        <div className="text-xs text-muted">{u.email}</div>
                      </td>
                      <td className="px-3 py-3">
                        {u.role.name}
                        {u.client && <div className="text-xs text-muted">{u.client.companyName}</div>}
                      </td>
                      <td className="px-3 py-3">
                        <Badge tone={u.status === "ACTIVE" ? "success" : "danger"}>{u.status.toLowerCase()}</Badge>
                        {u.lockedUntil && u.lockedUntil > new Date() && <Badge tone="warning" className="ml-1">locked</Badge>}
                        {u.totpEnabledAt && <Badge tone="accent" className="ml-1" title="Two-step sign-in is on">2-step</Badge>}
                      </td>
                      <td className="px-3 py-3 text-xs text-muted tabular-nums">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "Never"}</td>
                      <td className="px-5 py-3 text-right">
                        {manageable && (
                          <form action={setUserStatusAction}>
                            <input type="hidden" name="userId" value={u.id} />
                            <input type="hidden" name="status" value={u.status === "ACTIVE" ? "DISABLED" : "ACTIVE"} />
                            <Button size="sm" variant={u.status === "ACTIVE" ? "secondary" : "primary"} type="submit">
                              {u.status === "ACTIVE" ? "Disable" : "Enable"}
                            </Button>
                          </form>
                        )}
                        {manageable && <ResetPasswordForm userId={u.id} name={u.name} />}
                        {manageable && u.totpEnabledAt && (
                          <form action={resetUserTwoFactorAction} className="mt-1">
                            <input type="hidden" name="userId" value={u.id} />
                            <Button size="sm" variant="ghost" type="submit" title="For staff who lost their phone and recovery codes">
                              Reset 2-step
                            </Button>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Create user" description="Staff accounts get an employee profile automatically." />
            <div className="p-5">
              <CreateUserForm
                roles={assignable.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
                clients={clients.map((c) => ({ value: c.id, label: c.companyName }))}
              />
            </div>
          </Card>
          <Card>
            <CardHeader title="Roles" description="Permission count per role" />
            <ul className="divide-y divide-border text-sm">
              {ROLE_KEYS.map((k) => {
                const r = roles.find((x) => x.key === k);
                return (
                  <li key={k} className="flex justify-between px-5 py-2.5">
                    <span>{ROLE_LABELS[k]}</span>
                    <span className="text-muted tabular-nums">{r?._count.permissions ?? 0}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
