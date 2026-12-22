"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta, type SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { clientWhere } from "@/lib/rbac/scope-rules";
import { currencyCode, optDate, optEmail, optId, optMoney, optText, reqDate, zodFieldErrors, type FormState } from "@/lib/forms";
import { readTierRows } from "@/lib/commission-tiers";
import { detectImageType, MAX_LOGO_BYTES } from "@/lib/images";

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError) return { error: e.message };
  logServerError("action", what, e);
  return { error: "Something went wrong. Please try again." };
}

async function scopedClient(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const c = await db.client.findFirst({ where: { AND: [clientWhere(ctx), { id }] } });
  if (!c) throw new AuthorizationError("Client not found or outside your access.");
  return c;
}

const optUrl = optText(500).refine((v) => v === null || /^https?:\/\/\S+$/i.test(v), "Start the link with https://");

const ClientSchema = z.object({
  companyName: z.string().trim().min(2, "Enter the company name.").max(160),
  legalName: optText(200),
  industry: optText(80),
  website: optUrl,
  email: optEmail,
  phone: optText(40),
  country: optText(2).refine((v) => v === null || /^[A-Za-z]{2}$/.test(v), "Use a 2-letter country code, e.g. ZA."),
  address: optText(500),
  status: z.enum(["PROSPECT", "ACTIVE", "PAUSED", "CHURNED"]),
  currency: currencyCode,
  accountManagerId: optId,
  ownerFirstName: optText(80),
  ownerLastName: optText(80),
  notes: optText(5000),
});

function clientData(v: z.infer<typeof ClientSchema>) {
  return { ...v, country: v.country?.toUpperCase() ?? null };
}

export async function createClientAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage");
    const parsed = ClientSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    if (v.accountManagerId && !(await db.employee.count({ where: { id: v.accountManagerId, status: { not: "TERMINATED" } } }))) return { fieldErrors: { accountManagerId: "Employee not found." } };
    if (await db.client.findFirst({ where: { companyName: { equals: v.companyName, mode: "insensitive" } }, select: { id: true } })) return { fieldErrors: { companyName: "A client with this name already exists." } };
    const { ip } = await requestMeta();
    const c = await db.$transaction(async (tx) => {
      const c = await tx.client.create({ data: clientData(v) });
      await audit({ actorId: user.id, action: "client.create", entityType: "Client", entityId: c.id, after: { companyName: v.companyName, status: v.status }, ipAddress: ip }, tx);
      return c;
    });
    revalidatePath("/clients");
    return { ok: true, redirectTo: `/clients/${c.id}/manage` };
  } catch (e) {
    return fail(e, "createClientAction");
  }
}

export async function updateClientAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage");
    const parsed = ClientSchema.extend({ id: z.string().min(1).max(40) }).safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const { id, ...v } = parsed.data;
    const before = await scopedClient(user, id);
    if (v.accountManagerId && v.accountManagerId !== before.accountManagerId && !(await db.employee.count({ where: { id: v.accountManagerId, status: { not: "TERMINATED" } } }))) return { fieldErrors: { accountManagerId: "Employee not found." } };
    if (await db.client.findFirst({ where: { id: { not: id }, companyName: { equals: v.companyName, mode: "insensitive" } }, select: { id: true } })) return { fieldErrors: { companyName: "Another client has this name." } };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.client.update({ where: { id }, data: clientData(v) });
      await audit(
        {
          actorId: user.id,
          action: "client.update",
          entityType: "Client",
          entityId: id,
          before: { companyName: before.companyName, status: before.status, currency: before.currency, accountManagerId: before.accountManagerId },
          after: { companyName: v.companyName, status: v.status, currency: v.currency, accountManagerId: v.accountManagerId },
          ipAddress: ip,
        },
        tx,
      );
    });
    revalidatePath(`/clients/${id}`);
    revalidatePath(`/clients/${id}/manage`);
    return { ok: true, message: "Client saved." };
  } catch (e) {
    return fail(e, "updateClientAction");
  }
}

const ContactSchema = z.object({
  clientId: z.string().min(1).max(40),
  contactId: optId,
  name: z.string().trim().min(2, "Enter a name.").max(120),
  title: optText(120),
  email: optEmail,
  phone: optText(40),
  isPrimary: z.string().optional(),
});

export async function saveContactAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage");
    const parsed = ContactSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    await scopedClient(user, v.clientId);
    const data = { name: v.name, title: v.title, email: v.email, phone: v.phone, isPrimary: v.isPrimary === "on" };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      if (data.isPrimary) await tx.clientContact.updateMany({ where: { clientId: v.clientId, isPrimary: true, ...(v.contactId ? { id: { not: v.contactId } } : {}) }, data: { isPrimary: false } });
      if (v.contactId) {
        const before = await tx.clientContact.findFirst({ where: { id: v.contactId, clientId: v.clientId } });
        if (!before) throw new AuthorizationError("Contact not found.");
        await tx.clientContact.update({ where: { id: v.contactId }, data });
        await audit({ actorId: user.id, action: "client.contact.update", entityType: "ClientContact", entityId: v.contactId, before: { name: before.name, email: before.email, phone: before.phone }, after: { name: v.name, email: v.email, phone: v.phone }, ipAddress: ip }, tx);
      } else {
        const c = await tx.clientContact.create({ data: { ...data, clientId: v.clientId } });
        await audit({ actorId: user.id, action: "client.contact.create", entityType: "ClientContact", entityId: c.id, after: { clientId: v.clientId, name: v.name }, ipAddress: ip }, tx);
      }
    });
    revalidatePath(`/clients/${v.clientId}/manage`);
    return { ok: true, message: v.contactId ? "Contact saved." : "Contact added." };
  } catch (e) {
    return fail(e, "saveContactAction");
  }
}

export async function removeContactAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage");
    const v = z.object({ clientId: z.string().min(1).max(40), contactId: z.string().min(1).max(40) }).parse(Object.fromEntries(formData));
    await scopedClient(user, v.clientId);
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      const before = await tx.clientContact.findFirst({ where: { id: v.contactId, clientId: v.clientId } });
      if (!before) throw new AuthorizationError("Contact not found.");
      await tx.clientContact.delete({ where: { id: v.contactId } });
      // The full record is kept in the audit log.
      await audit({ actorId: user.id, action: "client.contact.remove", entityType: "ClientContact", entityId: v.contactId, before: { clientId: before.clientId, name: before.name, title: before.title, email: before.email, phone: before.phone }, ipAddress: ip }, tx);
    });
    revalidatePath(`/clients/${v.clientId}/manage`);
    return { ok: true, message: "Contact removed." };
  } catch (e) {
    return fail(e, "removeContactAction");
  }
}

const ContractSchema = z.object({
  clientId: z.string().min(1).max(40),
  contractId: optId,
  title: z.string().trim().min(2, "Enter a title.").max(160),
  status: z.enum(["DRAFT", "ACTIVE", "EXPIRED", "TERMINATED"]),
  startDate: reqDate,
  endDate: optDate,
  documentUrl: optUrl,
  terms: optText(10000),
});

export async function saveContractAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage");
    const parsed = ContractSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    if (v.endDate && v.endDate < v.startDate) return { fieldErrors: { endDate: "End date is before the start date." } };
    await scopedClient(user, v.clientId);
    const data = { title: v.title, status: v.status, startDate: v.startDate, endDate: v.endDate, documentUrl: v.documentUrl, terms: v.terms };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      if (v.contractId) {
        const before = await tx.contract.findFirst({ where: { id: v.contractId, clientId: v.clientId } });
        if (!before) throw new AuthorizationError("Contract not found.");
        await tx.contract.update({ where: { id: v.contractId }, data });
        await audit({ actorId: user.id, action: "client.contract.update", entityType: "Contract", entityId: v.contractId, before: { title: before.title, status: before.status, startDate: before.startDate.toISOString(), endDate: before.endDate?.toISOString() ?? null }, after: { title: v.title, status: v.status, startDate: v.startDate.toISOString(), endDate: v.endDate?.toISOString() ?? null }, ipAddress: ip }, tx);
      } else {
        const c = await tx.contract.create({ data: { ...data, clientId: v.clientId } });
        await audit({ actorId: user.id, action: "client.contract.create", entityType: "Contract", entityId: c.id, after: { clientId: v.clientId, title: v.title, status: v.status }, ipAddress: ip }, tx);
      }
    });
    revalidatePath(`/clients/${v.clientId}/manage`);
    return { ok: true, message: v.contractId ? "Contract saved." : "Contract added." };
  } catch (e) {
    return fail(e, "saveContractAction");
  }
}

const AgreementSchema = z
  .object({
    clientId: z.string().min(1).max(40),
    name: z.string().trim().min(2, "Name the agreement.").max(120),
    type: z.enum(["PERCENTAGE", "FIXED", "TIERED"]),
    basis: z.enum(["DEAL_VALUE", "AGENCY_REVENUE"]),
    percentageRate: optText(12),
    fixedAmount: optText(16),
    monthlyFee: optMoney,
    meetingFee: optMoney,
    currency: currencyCode,
    contractId: optId,
    effectiveFrom: reqDate,
    effectiveTo: optDate,
  })
  .superRefine((v, ctx) => {
    if (v.type === "PERCENTAGE") {
      const n = Number(v.percentageRate);
      if (!v.percentageRate || !Number.isFinite(n) || n < 0 || n > 100 || !/^\d{1,3}(\.\d{1,3})?$/.test(v.percentageRate)) ctx.addIssue({ code: "custom", path: ["percentageRate"], message: "Enter a rate between 0 and 100." });
    }
    if (v.type === "FIXED" && (!v.fixedAmount || !/^\d{1,12}(\.\d{1,2})?$/.test(v.fixedAmount.replace(/[,\s]/g, "")))) ctx.addIssue({ code: "custom", path: ["fixedAmount"], message: "Enter an amount like 500 or 500.00." });
    if (v.effectiveTo && v.effectiveTo < v.effectiveFrom) ctx.addIssue({ code: "custom", path: ["effectiveTo"], message: "End is before the start." });
  });

/**
 * Client commission agreements: what the client pays the agency per sale.
 * Terms are immutable once created (so past commission calculations stay
 * reproducible); to change terms, end the old agreement and add a new one.
 */
export async function createClientAgreementAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage", "finance.manage");
    const parsed = AgreementSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    await scopedClient(user, v.clientId);
    if (v.contractId && !(await db.contract.count({ where: { id: v.contractId, clientId: v.clientId } }))) return { fieldErrors: { contractId: "Contract not found." } };
    let tiers: { min: number; max: number | null; rate: number }[] = [];
    if (v.type === "TIERED") {
      const r = readTierRows((k) => (formData.get(k) as string | null) ?? null);
      if (r.error) return { fieldErrors: { tiers: r.error } };
      tiers = r.tiers;
    }
    const monthlyFee = Number(v.monthlyFee ?? 0) > 0 ? v.monthlyFee : null;
    const meetingFee = Number(v.meetingFee ?? 0) > 0 ? v.meetingFee : null;
    if (monthlyFee || meetingFee) {
      // Two agreements with fees on the same day would bill the client twice.
      const overlap = await db.commissionAgreement.findFirst({
        where: {
          clientId: v.clientId,
          party: "CLIENT",
          effectiveFrom: { lte: v.effectiveTo ?? new Date("9999-12-31T00:00:00Z") },
          AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: v.effectiveFrom } }] }, { OR: [{ monthlyFee: { not: null } }, { meetingFee: { not: null } }] }],
        },
        select: { name: true },
      });
      if (overlap) return { fieldErrors: { effectiveFrom: `"${overlap.name}" already bills fees on these dates. End it first and start this one the day after it ends.` } };
    }
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      const a = await tx.commissionAgreement.create({
        data: {
          name: v.name,
          party: "CLIENT",
          type: v.type,
          basis: v.basis,
          percentageRate: v.type === "PERCENTAGE" ? v.percentageRate : null,
          fixedAmount: v.type === "FIXED" ? v.fixedAmount!.replace(/[,\s]/g, "") : null,
          monthlyFee,
          meetingFee,
          currency: v.currency,
          clientId: v.clientId,
          contractId: v.contractId,
          effectiveFrom: v.effectiveFrom,
          effectiveTo: v.effectiveTo,
          tiers: tiers.length ? { create: tiers.map((t) => ({ minAmount: t.min, maxAmount: t.max, rate: t.rate })) } : undefined,
        },
      });
      await audit(
        {
          actorId: user.id,
          action: "commission.agreement.create",
          entityType: "CommissionAgreement",
          entityId: a.id,
          after: { clientId: v.clientId, name: v.name, type: v.type, basis: v.basis, percentageRate: v.percentageRate, fixedAmount: v.fixedAmount, monthlyFee, meetingFee, currency: v.currency, tiers, effectiveFrom: v.effectiveFrom.toISOString(), effectiveTo: v.effectiveTo?.toISOString() ?? null },
          ipAddress: ip,
        },
        tx,
      );
    });
    revalidatePath(`/clients/${v.clientId}/manage`);
    return { ok: true, message: "Agreement added." };
  } catch (e) {
    return fail(e, "createClientAgreementAction");
  }
}

export async function setAgreementActiveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage", "finance.manage");
    const v = z.object({ clientId: z.string().min(1).max(40), agreementId: z.string().min(1).max(40), active: z.enum(["true", "false"]) }).parse(Object.fromEntries(formData));
    await scopedClient(user, v.clientId);
    const before = await db.commissionAgreement.findFirst({ where: { id: v.agreementId, clientId: v.clientId, party: "CLIENT" } });
    if (!before) return { error: "Agreement not found." };
    const active = v.active === "true";
    // Reopening would bill the months it was closed, or overlap a newer agreement.
    if (active && (before.monthlyFee !== null || before.meetingFee !== null)) return { error: "An agreement with monthly or meeting fees can't be reactivated. Add a new one instead." };
    const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.commissionAgreement.update({
        where: { id: before.id },
        // Ending an agreement closes it today unless it already ended earlier.
        data: active ? { isActive: true, effectiveTo: null } : { isActive: false, effectiveTo: before.effectiveTo && before.effectiveTo < today ? before.effectiveTo : today },
      });
      await audit({ actorId: user.id, action: active ? "commission.agreement.reactivate" : "commission.agreement.end", entityType: "CommissionAgreement", entityId: before.id, before: { isActive: before.isActive, effectiveTo: before.effectiveTo?.toISOString() ?? null }, after: { isActive: active }, ipAddress: ip }, tx);
    });
    revalidatePath(`/clients/${v.clientId}/manage`);
    return { ok: true, message: active ? "Agreement reactivated." : "Agreement ended." };
  } catch (e) {
    return fail(e, "setAgreementActiveAction");
  }
}

/** Uploads the client's profile picture / logo. PNG, JPEG or WebP up to 1 MB, checked by file signature. */
export async function uploadClientLogoAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage");
    const clientId = z.string().min(1).max(40).parse(formData.get("clientId"));
    await scopedClient(user, clientId);
    const file = formData.get("logo");
    if (!(file instanceof File) || file.size === 0) return { fieldErrors: { logo: "Choose an image." } };
    if (file.size > MAX_LOGO_BYTES) return { fieldErrors: { logo: "The image is larger than 1 MB." } };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = detectImageType(bytes);
    if (!mime) return { fieldErrors: { logo: "Use a PNG, JPEG or WebP image." } };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.client.update({ where: { id: clientId }, data: { logo: bytes, logoMimeType: mime, logoUpdatedAt: new Date() } });
      await audit({ actorId: user.id, action: "client.logo.update", entityType: "Client", entityId: clientId, after: { mime, bytes: bytes.length }, ipAddress: ip }, tx);
    });
    revalidatePath("/clients");
    revalidatePath(`/clients/${clientId}`);
    revalidatePath(`/clients/${clientId}/manage`);
    return { ok: true, message: "Picture updated." };
  } catch (e) {
    return fail(e, "uploadClientLogoAction");
  }
}

export async function removeClientLogoAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("clients.manage");
    const clientId = z.string().min(1).max(40).parse(formData.get("clientId"));
    await scopedClient(user, clientId);
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.client.update({ where: { id: clientId }, data: { logo: null, logoMimeType: null, logoUpdatedAt: new Date() } });
      await audit({ actorId: user.id, action: "client.logo.remove", entityType: "Client", entityId: clientId, ipAddress: ip }, tx);
    });
    revalidatePath("/clients");
    revalidatePath(`/clients/${clientId}/manage`);
    return { ok: true, message: "Picture removed." };
  } catch (e) {
    return fail(e, "removeClientLogoAction");
  }
}
