import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/guards";
import { changePasswordAction } from "@/server/actions/account";
import { ActionForm, Field } from "@/components/forms/form";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage() {
  const user = await requireUser();
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="Your account" description={`${user.name} · ${user.email} · ${user.roleName}`} />
      <Card>
        <CardHeader title="Change password" description="12+ characters, mixing at least three of: lower case, upper case, numbers, symbols." />
        <CardBody>
          <ActionForm action={changePasswordAction} submitLabel="Change password" resetOnSuccess>
            <Field name="currentPassword" label="Current password"><Input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required /></Field>
            <Field name="newPassword" label="New password"><Input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required /></Field>
            <Field name="confirmPassword" label="Confirm new password"><Input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required /></Field>
          </ActionForm>
        </CardBody>
      </Card>
    </div>
  );
}
