import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  const user = await getSessionUser();
  if (user) redirect(user.role === "CLIENT" ? "/portal" : "/");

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
          <h1 className="text-lg font-semibold">Sign in</h1>
          <p className="mt-1 text-sm text-muted">Use the account your administrator created for you.</p>
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
