"use client";

import { useActionState } from "react";
import { resetUserPasswordAction, type ActionState } from "@/server/actions/users";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ResetPasswordForm({ userId, name }: { userId: string; name: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(resetUserPasswordAction, {});
  return (
    <details className="mt-1 text-left">
      <summary className="cursor-pointer text-xs text-accent">Set password</summary>
      <form action={action} className="mt-2 flex flex-wrap items-start justify-end gap-2">
        <input type="hidden" name="userId" value={userId} />
        <div>
          <Input name="password" type="password" autoComplete="new-password" placeholder="New password" aria-label={`New password for ${name}`} className="h-8 w-44 text-xs" required />
          {state.fieldErrors?.password && <p className="mt-1 max-w-44 text-[11px] text-danger">{state.fieldErrors.password}</p>}
        </div>
        <Button type="submit" size="sm" variant="secondary" disabled={pending}>{pending ? "Saving…" : "Set"}</Button>
        {state.error && <p role="alert" className="w-full text-right text-[11px] text-danger">{state.error}</p>}
        {state.ok && <p role="status" className="w-full text-right text-[11px] text-success">Password set. Their sessions were ended.</p>}
      </form>
    </details>
  );
}
