import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { ROLE_KEYS } from "@/lib/rbac/permissions";
import { canAssignRole } from "@/lib/rbac/role-hierarchy";
import { allEmployeeOptions, teamOptions } from "@/server/options";
import { createEmployeeAction } from "@/server/actions/employees";
import { ActionForm } from "@/components/forms/form";
import { EmployeeFields } from "@/components/sales/employee-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";

export const metadata: Metadata = { title: "Add employee" };

export default async function NewEmployeePage() {
  const user = await requirePagePermission("employees.manage");
  const [managers, teams] = await Promise.all([allEmployeeOptions(), teamOptions()]);
  const positions = ROLE_KEYS.filter((r) => r !== "CLIENT" && canAssignRole(user.role, r));
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        eyebrow={<Link href="/sales" className="hover:underline">Sales Operations</Link>}
        title="Add employee"
        description="Creates an employee profile without a login. To give someone a login, create a user in Users & Access with the same email and it links to this profile."
      />
      <Card>
        <CardBody>
          <ActionForm action={createEmployeeAction} submitLabel="Add employee">
            <EmployeeFields mode="create" managers={managers} teams={teams} positions={positions} d={{ position: "APPOINTMENT_SETTER" }} />
          </ActionForm>
        </CardBody>
      </Card>
    </div>
  );
}
