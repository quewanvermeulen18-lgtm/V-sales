"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/guards";

/** Marks an error group as handled. It reopens by itself if it happens again. */
export async function resolveErrorAction(formData: FormData): Promise<void> {
  const actor = await authorize("audit.view");
  const id = String(formData.get("id") ?? "");
  if (!id || id.length > 40) return;
  const res = await db.errorEvent.updateMany({ where: { id, resolvedAt: null }, data: { resolvedAt: new Date() } });
  if (res.count) await audit({ actorId: actor.id, action: "system.error_resolved", entityType: "ErrorEvent", entityId: id });
  revalidatePath("/settings/errors");
}
