"use client";

import Link from "next/link";
import { useActionState } from "react";
import { verifyLoginAction, type LoginState } from "@/server/actions/auth";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function VerifyForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(verifyLoginAction, {});
  return (
    <form action={action} className="mt-6 space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="code">Code</Label>
        <Input
          id="code"
          name="code"
          inputMode="text"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={20}
          placeholder="123456"
          required
          autoFocus
          className="font-mono tracking-widest"
        />
      </div>
      {state.error && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}{" "}
          {state.restart && <Link href="/login" className="font-medium underline">Sign in again</Link>}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={pending || state.restart}>
        {pending ? "Checking…" : "Verify"}
      </Button>
    </form>
  );
}
