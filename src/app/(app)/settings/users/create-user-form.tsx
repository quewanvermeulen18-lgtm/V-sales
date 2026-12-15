"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createUserAction, type ActionState } from "@/server/actions/users";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";

type Opt = { value: string; label: string };

function FieldError({ msg }: { msg?: string }) {
  return msg ? <p className="text-xs text-danger">{msg}</p> : null;
}

export function CreateUserForm({ roles, clients }: { roles: Opt[]; clients: Opt[] }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(createUserAction, {});
  const [role, setRole] = useState(roles.find((r) => r.value === "APPOINTMENT_SETTER")?.value ?? roles[0]?.value ?? "");
  const formRef = useRef<HTMLFormElement>(null);
  const fe = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  if (!roles.length) return <p className="text-sm text-muted">Your role cannot create accounts.</p>;

  return (
    <form ref={formRef} action={action} className="space-y-3" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="name">Full name</Label>
        <Input id="name" name="name" required />
        <FieldError msg={fe.name} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" required />
        <FieldError msg={fe.email} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="role">Role</Label>
        <Select id="role" name="role" value={role} onChange={(e) => setRole(e.target.value)}>
          {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </Select>
        <FieldError msg={fe.role} />
      </div>
      {role === "CLIENT" ? (
        <div className="space-y-1.5">
          <Label htmlFor="clientId">Client</Label>
          <Select id="clientId" name="clientId" defaultValue="">
            <option value="" disabled>{clients.length ? "Choose a client" : "No clients yet"}</option>
            {clients.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
          <FieldError msg={fe.clientId} />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="phone">Phone</Label>
            <Input id="phone" name="phone" type="tel" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="startDate">Start date</Label>
            <Input id="startDate" name="startDate" type="date" />
            <FieldError msg={fe.startDate} />
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="password">Temporary password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" required />
        <p className="text-[11px] text-subtle">12+ characters, mixing at least three of: lower, upper, number, symbol.</p>
        <FieldError msg={fe.password} />
      </div>
      {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
      {state.ok && <p role="status" className="text-sm text-success">User created.</p>}
      <Button type="submit" disabled={pending} className="w-full">{pending ? "Creating…" : "Create user"}</Button>
    </form>
  );
}
