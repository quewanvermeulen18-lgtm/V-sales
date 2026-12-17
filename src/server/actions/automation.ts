"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta } from "@/lib/auth/session";
import { automationDef, AUTOMATION_KEYS, type AutomationKey } from "@/lib/automation";
import { API_SCOPE_KEYS, generateApiKey } from "@/lib/api-keys";
import { zodFieldErrors, type FormState } from "@/lib/forms";
import { ensureAutomationRules, runScheduledAutomations } from "@/server/automation/engine";

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError) return { error: e.message };
  logServerError("action", what, e);
  return { error: "Something went wrong. Please try again." };
}

const KeySchema = z.enum(AUTOMATION_KEYS as [AutomationKey, ...AutomationKey[]]);

export async function setAutomationEnabledAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("automation.manage");
    const key = KeySchema.safeParse(formData.get("key"));
    if (!key.success) return { error: "Unknown automation." };
    const enabled = formData.get("enabled") === "on";
    await ensureAutomationRules();
    const before = await db.automationRule.findUnique({ where: { key: key.data }, select: { id: true, enabled: true } });
    if (!before) return { error: "Unknown automation." };
    if (before.enabled === enabled) return { ok: true, message: enabled ? "Already on." : "Already off." };
    await db.automationRule.update({ where: { id: before.id }, data: { enabled } });
    const { ip } = await requestMeta();
    await audit({ actorId: user.id, action: enabled ? "automation.enable" : "automation.disable", entityType: "AutomationRule", entityId: before.id, before: { enabled: before.enabled }, after: { enabled, key: key.data }, ipAddress: ip });
    revalidatePath("/automation");
    return { ok: true, message: `${automationDef(key.data)!.name} switched ${enabled ? "on" : "off"}.` };
  } catch (e) {
    return fail(e, "setAutomationEnabledAction");
  }
}

/** Runs the scheduled automations now (switched-off ones too when one is named). Each job still runs at most once per day. */
export async function runAutomationsNowAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("automation.manage");
    const raw = formData.get("key");
    const only = raw ? KeySchema.safeParse(raw) : null;
    if (only && !only.success) return { error: "Unknown automation." };
    const report = await runScheduledAutomations(new Date(), { force: !!only?.data, only: only?.data });
    const { ip } = await requestMeta();
    await audit({ actorId: user.id, action: "automation.run", after: { only: only?.data ?? null, results: report.results }, ipAddress: ip });
    revalidatePath("/automation");
    revalidatePath("/", "layout");
    const parts = Object.entries(report.results).map(([k, v]) => `${automationDef(k)?.name ?? k}: ${v === "DUPLICATE" ? "already ran today" : v === "DISABLED" ? "off" : v.toLowerCase()}`);
    return { ok: true, message: parts.length ? parts.join(" · ") : "Nothing to run." };
  } catch (e) {
    return fail(e, "runAutomationsNowAction");
  }
}

const NewKey = z.object({
  name: z.string().trim().min(2, "Give the key a name, e.g. 'Website form'.").max(80),
  scopes: z.array(z.enum(API_SCOPE_KEYS as [string, ...string[]])).min(1, "Choose at least one permission."),
  expiresInDays: z.enum(["30", "90", "365", "never"]),
});

export async function createApiKeyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("integrations.manage");
    const v = NewKey.safeParse({ name: formData.get("name"), scopes: formData.getAll("scopes"), expiresInDays: formData.get("expiresInDays") ?? "never" });
    if (!v.success) return { fieldErrors: zodFieldErrors(v.error) };
    const active = await db.apiKey.count({ where: { revokedAt: null } });
    if (active >= 25) return { error: "You already have 25 active keys. Revoke unused ones first." };
    const { key, prefix, hash } = generateApiKey();
    const expiresAt = v.data.expiresInDays === "never" ? null : new Date(Date.now() + Number(v.data.expiresInDays) * 86400_000);
    const row = await db.apiKey.create({ data: { name: v.data.name, prefix, keyHash: hash, scopes: v.data.scopes, createdById: user.id, expiresAt } });
    const { ip } = await requestMeta();
    await audit({ actorId: user.id, action: "apikey.create", entityType: "ApiKey", entityId: row.id, after: { name: row.name, prefix, scopes: v.data.scopes, expiresAt: expiresAt?.toISOString() ?? null }, ipAddress: ip });
    revalidatePath("/settings/integrations");
    return { ok: true, message: "Key created. Copy it now: it won't be shown again.", secret: key };
  } catch (e) {
    return fail(e, "createApiKeyAction");
  }
}

export async function revokeApiKeyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("integrations.manage");
    const id = z.string().trim().min(1).max(40).safeParse(formData.get("id"));
    if (!id.success) return { error: "Unknown key." };
    const r = await db.apiKey.updateMany({ where: { id: id.data, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) return { error: "That key is already revoked." };
    const { ip } = await requestMeta();
    await audit({ actorId: user.id, action: "apikey.revoke", entityType: "ApiKey", entityId: id.data, ipAddress: ip });
    revalidatePath("/settings/integrations");
    return { ok: true, message: "Key revoked. Requests using it now fail." };
  } catch (e) {
    return fail(e, "revokeApiKeyAction");
  }
}
