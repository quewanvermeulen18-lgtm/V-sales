"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta } from "@/lib/auth/session";
import type { FormState } from "@/lib/forms";
import { readOffer } from "@/lib/offer";
import { OFFER_SETTING } from "@/server/offer";
import { logServerError } from "@/server/error-log";

/** Saves the calculator's numbers as the agency's standard offer (its starting values). */
export async function saveStandardOfferAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const { inputs, errors } = readOffer((k) => formData.get(k) as string | null);
    if (Object.keys(errors).length) return { error: "Fix the numbers above first." };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      const before = await tx.setting.findUnique({ where: { key: OFFER_SETTING } });
      await tx.setting.upsert({ where: { key: OFFER_SETTING }, create: { key: OFFER_SETTING, value: inputs }, update: { value: inputs } });
      await audit({ actorId: user.id, action: "offer.save", entityType: "Setting", entityId: OFFER_SETTING, before: before?.value ?? undefined, after: inputs, ipAddress: ip }, tx);
    });
    revalidatePath("/offer");
    return { ok: true, message: "Saved as your standard offer." };
  } catch (e) {
    if (e instanceof AuthorizationError) return { error: e.message };
    logServerError("action", "saveStandardOfferAction", e);
    return { error: "Something went wrong. Please try again." };
  }
}
