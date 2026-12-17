"use client";

import { createContext, useActionState, useContext, useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { FormState } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { cn } from "@/components/ui/cn";

const FormCtx = createContext<FormState>({});

/**
 * Generic form shell around a server action. Fields are passed as children
 * (they can be rendered on the server with default values) and read their
 * error message from context with <Field>.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel,
  resetOnSuccess = false,
  className,
  submitVariant = "primary",
  inlineSubmit = false,
}: {
  action: (prev: FormState, data: FormData) => Promise<FormState>;
  children: ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  resetOnSuccess?: boolean;
  className?: string;
  submitVariant?: "primary" | "secondary" | "danger";
  inlineSubmit?: boolean;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (state.ok && state.redirectTo) router.push(state.redirectTo);
    else if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess, router]);

  return (
    <FormCtx.Provider value={state}>
      <form ref={ref} action={formAction} noValidate className={cn(inlineSubmit ? "flex flex-wrap items-end gap-2" : "space-y-3", className)}>
        {children}
        {state.error && <p role="alert" className="w-full text-sm text-danger">{state.error}</p>}
        {state.ok && state.message && !state.redirectTo && <p role="status" className="w-full text-sm text-success">{state.message}</p>}
        {state.ok && state.secret && (
          <code className="block w-full select-all whitespace-pre-line break-all rounded-md border border-accent bg-accent-soft px-3 py-2 font-mono text-xs" data-secret>
            {state.secret}
          </code>
        )}
        <Button type="submit" variant={submitVariant} disabled={pending} size={inlineSubmit ? "sm" : "md"} className={inlineSubmit ? "" : "w-full sm:w-auto"}>
          {pending ? (pendingLabel ?? "Saving…") : submitLabel}
        </Button>
      </form>
    </FormCtx.Provider>
  );
}

export function Field({ name, label, hint, children, className, htmlFor }: { name: string; label: string; hint?: string; children: ReactNode; className?: string; htmlFor?: string }) {
  const state = useContext(FormCtx);
  const err = state.fieldErrors?.[name];
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor ?? name}>{label}</Label>
      {children}
      {hint && !err && <p className="text-[11px] text-subtle">{hint}</p>}
      {err && <p className="text-xs text-danger">{err}</p>}
    </div>
  );
}
