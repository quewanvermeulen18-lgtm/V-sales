import { z } from "zod";

/** Result returned by every form server action. */
export interface FormState {
  ok?: boolean;
  /** message shown on success */
  message?: string;
  error?: string;
  fieldErrors?: Record<string, string>;
  /** where to go after success (handled by the client form) */
  redirectTo?: string;
  /** a value shown once after success (e.g. a new API key); never stored in plain text */
  secret?: string;
}

export function zodFieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) {
    const k = String(i.path[0] ?? "form");
    out[k] ??= i.message;
  }
  return out;
}

/** Optional text input: "" → null, trimmed, max length. */
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters.`)
    .optional()
    .transform((v) => (v ? v : null));

/** Optional id from a <select>: "" → null. */
export const optId = z
  .string()
  .trim()
  .max(40)
  .optional()
  .transform((v) => (v ? v : null));

export const optEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email.");

/** Optional non-negative money amount with up to 2 decimals. */
export const optMoney = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.replace(/[,\s]/g, "") : null))
  .refine((v) => v === null || /^\d{1,12}(\.\d{1,2})?$/.test(v), "Enter an amount like 1500 or 1500.50.")
  .transform((v) => (v === null ? null : v));

/** Optional yyyy-mm-dd date → Date (UTC midnight) or null. */
export const optDate = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), "Enter a valid date.")
  .transform((v) => (v ? new Date(`${v}T00:00:00Z`) : null));

export const reqDate = optDate.refine((v): v is Date => v !== null, "Choose a date.");

/** ISO currency code, defaults to the base currency. */
export const currencyCode = z
  .string()
  .trim()
  .toUpperCase()
  .optional()
  .transform((v) => v || process.env.BASE_CURRENCY || "USD")
  .refine((v) => /^[A-Z]{3}$/.test(v), "Use a 3-letter currency code like USD.");

/** Date → yyyy-mm-dd for <input type=date> default values. */
export function dateInput(d: Date | null | undefined): string {
  return d ? d.toISOString().slice(0, 10) : "";
}
