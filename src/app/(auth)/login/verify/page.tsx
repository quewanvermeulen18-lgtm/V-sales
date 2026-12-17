import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { CHALLENGE_COOKIE } from "@/server/two-factor";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Two-step verification" };

export default async function VerifyPage() {
  const user = await getSessionUser();
  if (user) redirect(user.role === "CLIENT" ? "/portal" : "/");
  if (!(await cookies()).has(CHALLENGE_COOKIE)) redirect("/login");

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent text-lg font-bold">V</div>
          <div>
            <div className="text-base font-semibold">V Sales</div>
            <div className="text-xs text-muted">Command Center</div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-6">
          <h1 className="text-lg font-semibold">Two-step verification</h1>
          <p className="mt-1 text-sm text-muted">
            Enter the 6-digit code from your authenticator app. Lost your phone? Use one of your recovery codes instead.
          </p>
          <VerifyForm />
          <p className="mt-4 text-center text-xs text-muted">
            <Link href="/login" className="underline hover:text-fg">Back to sign in</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
