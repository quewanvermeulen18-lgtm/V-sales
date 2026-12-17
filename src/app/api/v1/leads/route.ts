import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { LEAD_STATUSES } from "@/lib/leads";
import { apiError, authenticateApi, clampLimit, parseSince } from "@/server/api-auth";
import { findDuplicates } from "@/server/lead-duplicates";
import { onLeadsCreated } from "@/server/automation/engine";

export const dynamic = "force-dynamic";

const LEAD_FIELDS = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  company: true,
  source: true,
  status: true,
  estimatedValue: true,
  currency: true,
  campaignId: true,
  ownerId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.LeadSelect;

function serialize(l: Prisma.LeadGetPayload<{ select: typeof LEAD_FIELDS }>) {
  return { ...l, estimatedValue: l.estimatedValue === null ? null : l.estimatedValue.toFixed(2) };
}

/** GET /api/v1/leads?since=ISO&status=NEW&limit=50&cursor=<id> — newest updates first. Scope: leads:read */
export async function GET(request: Request) {
  const caller = await authenticateApi(request, "leads:read");
  if (caller instanceof Response) return caller;
  const url = new URL(request.url);
  const since = parseSince(url.searchParams.get("since"));
  if (since === "invalid") return apiError(400, "`since` must be an ISO date-time.");
  const status = url.searchParams.get("status");
  if (status && !(LEAD_STATUSES as readonly string[]).includes(status)) return apiError(400, `\`status\` must be one of ${LEAD_STATUSES.join(", ")}.`);
  const limit = clampLimit(url.searchParams.get("limit"));
  const cursor = url.searchParams.get("cursor");
  const rows = await db.lead.findMany({
    where: { ...(since ? { updatedAt: { gte: since } } : {}), ...(status ? { status: status as (typeof LEAD_STATUSES)[number] } : {}) },
    select: LEAD_FIELDS,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, limit);
  return Response.json({ data: page.map(serialize), nextCursor: rows.length > limit ? page[page.length - 1]!.id : null }, { headers: { "Cache-Control": "no-store" } });
}

const Body = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "invalid email").nullish(),
  phone: z.string().trim().max(40).nullish(),
  company: z.string().trim().max(160).nullish(),
  source: z.string().trim().max(80).nullish(),
  estimatedValue: z.union([z.number(), z.string()]).nullish().transform((v, ctx) => {
    if (v === null || v === undefined || v === "") return null;
    const s = String(v).replace(/[,\s]/g, "");
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) {
      ctx.addIssue({ code: "custom", message: "must be a non-negative amount with up to 2 decimals" });
      return z.NEVER;
    }
    return s;
  }),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "must be a 3-letter ISO code").nullish(),
  campaignId: z.string().trim().max(40).nullish(),
  notes: z.string().trim().max(4000).nullish(),
  allowDuplicate: z.boolean().optional(),
});

/**
 * POST /api/v1/leads — create a lead (web forms, ad platforms, Zapier/Make).
 * Duplicates (same email or phone) are refused with 409 unless allowDuplicate is true.
 * Scope: leads:write
 */
export async function POST(request: Request) {
  const caller = await authenticateApi(request, "leads:write");
  if (caller instanceof Response) return caller;
  const text = await request.text();
  if (text.length > 20_000) return apiError(413, "Body too large (max 20 KB).");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return apiError(400, "Body must be JSON.");
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return apiError(422, "Invalid lead.", { fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join(".") || "body", i.message])) });
  const v = parsed.data;
  if (!v.email && !v.phone) return apiError(422, "Invalid lead.", { fields: { email: "Give an email or a phone number." } });
  if (v.campaignId) {
    const c = await db.campaign.findUnique({ where: { id: v.campaignId }, select: { status: true } });
    if (!c) return apiError(422, "Invalid lead.", { fields: { campaignId: "No campaign with this id." } });
    if (c.status === "COMPLETED") return apiError(422, "Invalid lead.", { fields: { campaignId: "This campaign is completed." } });
  }
  const dup = await findDuplicates(v.email ?? null, v.phone ?? null);
  if (dup.matches.length && !v.allowDuplicate) return apiError(409, `A lead with this ${dup.matches[0]!.by} already exists.`, { existingId: dup.matches[0]!.id });

  const lead = await db.$transaction(async (tx) => {
    const lead = await tx.lead.create({
      data: {
        fullName: v.fullName,
        email: v.email ?? null,
        emailNormalized: dup.emailNormalized,
        phone: v.phone ?? null,
        phoneNormalized: dup.phoneNormalized,
        company: v.company ?? null,
        source: v.source ?? "API",
        estimatedValue: v.estimatedValue,
        currency: v.currency ?? "USD",
        campaignId: v.campaignId ?? null,
        notes: v.notes ?? null,
      },
      select: LEAD_FIELDS,
    });
    await tx.leadActivity.create({ data: { leadId: lead.id, type: "IMPORT", content: `Received through the API (key "${caller.name}").`, metadata: { apiKeyId: caller.keyId } } });
    await audit({ action: "api.lead.create", entityType: "Lead", entityId: lead.id, after: { apiKeyId: caller.keyId, fullName: v.fullName, campaignId: v.campaignId ?? null } }, tx);
    return lead;
  });
  await onLeadsCreated([lead.id], null);
  const fresh = await db.lead.findUnique({ where: { id: lead.id }, select: LEAD_FIELDS });
  return Response.json({ data: serialize(fresh ?? lead) }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
