import "server-only";
import { db } from "@/lib/db";
import { readOffer, type OfferInputs } from "@/lib/offer";

export const OFFER_SETTING = "offer.standard";

export async function standardOffer(): Promise<OfferInputs | null> {
  const s = await db.setting.findUnique({ where: { key: OFFER_SETTING } });
  if (!s || typeof s.value !== "object" || s.value === null || Array.isArray(s.value)) return null;
  const v = s.value as Record<string, unknown>;
  return readOffer((k) => (typeof v[k] === "number" ? String(v[k]) : null)).inputs;
}
