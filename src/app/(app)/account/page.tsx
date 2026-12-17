import type { Metadata } from "next";
import QRCode from "qrcode";
import { requireUser } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { otpauthUrl } from "@/lib/auth/totp";
import {
  cancelTwoFactorSetupAction,
  changePasswordAction,
  confirmTwoFactorAction,
  disableTwoFactorAction,
  regenerateRecoveryCodesAction,
  startTwoFactorSetupAction,
} from "@/server/actions/account";
import { ActionForm, Field } from "@/components/forms/form";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = { title: "Your account" };

function groupSecret(s: string) {
  return s.replace(/(.{4})/g, "$1 ").trim();
}

export default async function AccountPage() {
  const user = await requireUser();
  const tf = await db.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { totpSecret: true, totpEnabledAt: true, recoveryCodes: true },
  });
  const enabled = !!tf.totpEnabledAt;
  const pendingSecret = !enabled && tf.totpSecret ? decryptSecret(tf.totpSecret) : null;
  const qrSvg = pendingSecret
    ? await QRCode.toString(otpauthUrl(pendingSecret, user.email), { type: "svg", margin: 1, color: { dark: "#000000", light: "#ffffff" } })
    : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="Your account" description={`${user.name} · ${user.email} · ${user.roleName}`} />

      <Card>
        <CardHeader
          title="Two-step sign-in"
          description="After your password, also ask for a code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password…)."
          action={enabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}
        />
        <CardBody className="space-y-4">
          {enabled && (
            <>
              <p className="text-sm text-muted">
                On since {tf.totpEnabledAt!.toISOString().slice(0, 10)}. {tf.recoveryCodes.length} unused recovery{" "}
                {tf.recoveryCodes.length === 1 ? "code" : "codes"} left.
              </p>
              <details className="rounded-md border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">Get new recovery codes</summary>
                <div className="mt-3">
                  <ActionForm action={regenerateRecoveryCodesAction} submitLabel="Create new codes" submitVariant="secondary" resetOnSuccess>
                    <Field name="password" label="Password" htmlFor="rc-password"><Input id="rc-password" name="password" type="password" autoComplete="current-password" required /></Field>
                    <Field name="code" label="Code from your app" htmlFor="rc-code"><Input id="rc-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={20} required /></Field>
                  </ActionForm>
                </div>
              </details>
              <details className="rounded-md border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">Turn off two-step sign-in</summary>
                <div className="mt-3">
                  <ActionForm action={disableTwoFactorAction} submitLabel="Turn off" submitVariant="danger">
                    <Field name="password" label="Password" htmlFor="off-password"><Input id="off-password" name="password" type="password" autoComplete="current-password" required /></Field>
                    <Field name="code" label="Code from your app or a recovery code" htmlFor="off-code"><Input id="off-code" name="code" autoComplete="one-time-code" maxLength={20} required /></Field>
                  </ActionForm>
                </div>
              </details>
            </>
          )}

          {!enabled && !pendingSecret && (
            <form action={startTwoFactorSetupAction}>
              <Button type="submit">Set up two-step sign-in</Button>
            </form>
          )}

          {pendingSecret && qrSvg && (
            <div className="space-y-4">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
                <li>Open your authenticator app and add an account by scanning this code.</li>
                <li>Type the 6-digit code it shows to finish.</li>
              </ol>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div
                  className="h-44 w-44 shrink-0 rounded-md bg-white p-2 [&>svg]:h-full [&>svg]:w-full"
                  role="img"
                  aria-label="QR code for your authenticator app"
                  // SVG generated on the server from our own otpauth URL.
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
                <div className="min-w-0 space-y-2 text-sm">
                  <p className="text-muted">Can&apos;t scan? Enter this key by hand (time-based):</p>
                  <code className="block select-all break-all rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs" data-totp-key>
                    {groupSecret(pendingSecret)}
                  </code>
                </div>
              </div>
              <ActionForm action={confirmTwoFactorAction} submitLabel="Turn on" pendingLabel="Checking…">
                <Field name="code" label="6-digit code" htmlFor="setup-code"><Input id="setup-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required className="max-w-40 font-mono tracking-widest" /></Field>
              </ActionForm>
              <form action={cancelTwoFactorSetupAction}>
                <Button type="submit" variant="ghost" size="sm">Cancel setup</Button>
              </form>
            </div>
          )}
        </CardBody>
      </Card>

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
