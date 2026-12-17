import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { normalizeEmail, normalizePhone } from "@/lib/leads";

/** Existing leads with the same normalised email or phone. */
export async function findDuplicates(email: string | null, phone: string | null, exceptId?: string) {
  const emailNormalized = normalizeEmail(email);
  const phoneNormalized = normalizePhone(phone);
  const or: Prisma.LeadWhereInput[] = [];
  if (emailNormalized) or.push({ emailNormalized });
  if (phoneNormalized) or.push({ phoneNormalized });
  if (!or.length) return { emailNormalized, phoneNormalized, matches: [] as { id: string; by: "email" | "phone" }[] };
  const rows = await db.lead.findMany({
    where: { OR: or, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, emailNormalized: true, phoneNormalized: true },
    take: 5,
  });
  return {
    emailNormalized,
    phoneNormalized,
    matches: rows.map((r) => ({ id: r.id, by: (emailNormalized && r.emailNormalized === emailNormalized ? "email" : "phone") as "email" | "phone" })),
  };
}
