/**
 * Pure lead helpers (no DB access) — normalisation, duplicate keys, pipeline
 * order and the CSV parser used by the bulk import. Unit tested in tests/leads.test.ts.
 */

export const LEAD_STATUSES = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "APPOINTMENT_BOOKED",
  "APPOINTMENT_ATTENDED",
  "NEGOTIATION",
  "WON",
  "LOST",
] as const;
export type LeadStatusKey = (typeof LEAD_STATUSES)[number];

export const LEAD_STATUS_LABELS: Record<LeadStatusKey, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  APPOINTMENT_BOOKED: "Appointment booked",
  APPOINTMENT_ATTENDED: "Appointment attended",
  NEGOTIATION: "Negotiation",
  WON: "Won",
  LOST: "Lost",
};

export const OPEN_LEAD_STATUSES = LEAD_STATUSES.filter((s) => s !== "WON" && s !== "LOST");

export const LEAD_ACTIVITY_INPUT_TYPES = ["NOTE", "CALL", "EMAIL", "WHATSAPP", "SMS", "MEETING"] as const;
export type LeadActivityInputType = (typeof LEAD_ACTIVITY_INPUT_TYPES)[number];

export function normalizeEmail(email: string | null | undefined): string | null {
  const v = email?.trim().toLowerCase();
  return v ? v : null;
}

/**
 * Digits only, keeping the country code. A leading "00" international prefix
 * is treated like "+". Numbers with fewer than 7 digits are not usable for
 * duplicate detection and return null.
 */
export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  return digits.length >= 7 ? digits : null;
}

/** Index of existing leads used to flag duplicates by normalised email or phone. */
export class DuplicateIndex {
  private emails = new Map<string, string>();
  private phones = new Map<string, string>();

  add(id: string, emailNormalized: string | null, phoneNormalized: string | null) {
    if (emailNormalized && !this.emails.has(emailNormalized)) this.emails.set(emailNormalized, id);
    if (phoneNormalized && !this.phones.has(phoneNormalized)) this.phones.set(phoneNormalized, id);
  }

  /** Returns the id of the existing lead this one duplicates, and why. */
  find(emailNormalized: string | null, phoneNormalized: string | null): { id: string; by: "email" | "phone" } | null {
    if (emailNormalized && this.emails.has(emailNormalized)) return { id: this.emails.get(emailNormalized)!, by: "email" };
    if (phoneNormalized && this.phones.has(phoneNormalized)) return { id: this.phones.get(phoneNormalized)!, by: "phone" };
    return null;
  }
}

/**
 * RFC 4180 style CSV parser: commas or semicolons, quoted fields, escaped
 * quotes ("") and new lines inside quotes. Blank lines are dropped.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

export const IMPORT_FIELDS = ["fullName", "email", "phone", "company", "source", "estimatedValue", "notes"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

const HEADER_ALIASES: Record<string, ImportField> = {
  name: "fullName",
  fullname: "fullName",
  "full name": "fullName",
  "lead name": "fullName",
  contact: "fullName",
  email: "email",
  "e-mail": "email",
  "email address": "email",
  phone: "phone",
  "phone number": "phone",
  mobile: "phone",
  cell: "phone",
  whatsapp: "phone",
  company: "company",
  business: "company",
  organisation: "company",
  organization: "company",
  source: "source",
  "lead source": "source",
  value: "estimatedValue",
  "estimated value": "estimatedValue",
  estimatedvalue: "estimatedValue",
  "deal value": "estimatedValue",
  notes: "notes",
  note: "notes",
  comments: "notes",
};

/** Maps header cells to lead fields; unknown columns are ignored. */
export function mapHeaders(headers: string[]): (ImportField | null)[] {
  const seen = new Set<ImportField>();
  return headers.map((h) => {
    const key = h.trim().toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ");
    const f = HEADER_ALIASES[key] ?? HEADER_ALIASES[key.replace(/\s/g, "")] ?? null;
    if (!f || seen.has(f)) return null;
    seen.add(f);
    return f;
  });
}

export interface ImportRow {
  line: number;
  fullName: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  source: string | null;
  estimatedValue: number | null;
  notes: string | null;
}

export interface ImportRowError {
  line: number;
  message: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validates parsed CSV rows. Line numbers are 1-based and count the header. */
export function readImportRows(rows: string[][]): { rows: ImportRow[]; errors: ImportRowError[]; missingName: boolean } {
  const [header, ...body] = rows;
  if (!header) return { rows: [], errors: [], missingName: true };
  const map = mapHeaders(header);
  if (!map.includes("fullName")) return { rows: [], errors: [], missingName: true };
  const out: ImportRow[] = [];
  const errors: ImportRowError[] = [];
  body.forEach((cells, i) => {
    const line = i + 2;
    const get = (f: ImportField) => {
      const idx = map.indexOf(f);
      const v = idx >= 0 ? cells[idx]?.trim() : "";
      return v ? v : null;
    };
    const fullName = get("fullName");
    if (!fullName) return errors.push({ line, message: "Missing name." });
    if (fullName.length > 160) return errors.push({ line, message: "Name is too long." });
    const email = get("email");
    if (email && !EMAIL_RE.test(email)) return errors.push({ line, message: `Invalid email "${email.slice(0, 60)}".` });
    const raw = get("estimatedValue");
    let estimatedValue: number | null = null;
    if (raw) {
      const n = Number(raw.replace(/[^\d.-]/g, ""));
      if (!Number.isFinite(n) || n < 0) return errors.push({ line, message: `Invalid value "${raw.slice(0, 30)}".` });
      estimatedValue = Math.round(n * 100) / 100;
    }
    out.push({
      line,
      fullName,
      email,
      phone: get("phone")?.slice(0, 40) ?? null,
      company: get("company")?.slice(0, 160) ?? null,
      source: get("source")?.slice(0, 80) ?? null,
      estimatedValue,
      notes: get("notes")?.slice(0, 2000) ?? null,
    });
  });
  return { rows: out, errors, missingName: false };
}
