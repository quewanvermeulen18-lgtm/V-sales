import { describe, expect, it } from "vitest";
import { DuplicateIndex, mapHeaders, normalizeEmail, normalizePhone, parseCsv, readImportRows } from "@/lib/leads";
import { readTierRows, validateTiers } from "@/lib/commission-tiers";
import { parseLocalDateTime, toLocalDateTimeInput } from "@/lib/dates";

describe("lead normalisation", () => {
  it("normalises emails", () => {
    expect(normalizeEmail("  Jane@Acme.COM ")).toBe("jane@acme.com");
    expect(normalizeEmail("")).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
  });
  it("normalises phones to digits with country code", () => {
    expect(normalizePhone("+27 82 555-0101")).toBe("27825550101");
    expect(normalizePhone("0027 82 555 0101")).toBe("27825550101");
    expect(normalizePhone("(082) 555")).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
  });
});

describe("duplicate index", () => {
  it("matches on email first, then phone", () => {
    const idx = new DuplicateIndex();
    idx.add("a", "x@y.com", "111111111");
    expect(idx.find("x@y.com", null)).toEqual({ id: "a", by: "email" });
    expect(idx.find("other@y.com", "111111111")).toEqual({ id: "a", by: "phone" });
    expect(idx.find("other@y.com", "222222222")).toBeNull();
    expect(idx.find(null, null)).toBeNull();
  });
});

describe("CSV parsing", () => {
  it("handles quotes, escaped quotes, CRLF and blank lines", () => {
    const rows = parseCsv('Name,Notes\r\n"Doe, John","said ""hi""\nthen left"\r\n\r\nJane,ok\n');
    expect(rows).toEqual([["Name", "Notes"], ["Doe, John", 'said "hi"\nthen left'], ["Jane", "ok"]]);
  });
  it("detects semicolon delimiters and strips the BOM", () => {
    expect(parseCsv("﻿Name;Email\nA;a@b.co")).toEqual([["Name", "Email"], ["A", "a@b.co"]]);
  });
  it("maps loose headers and ignores unknown / repeated columns", () => {
    expect(mapHeaders(["Full Name", "E-mail", "Mobile", "Favourite colour", "phone"])).toEqual(["fullName", "email", "phone", null, null]);
  });
  it("validates rows with 1-based line numbers", () => {
    const r = readImportRows(parseCsv("Name,Email,Value\nA,a@b.co,1 500.50\n,x@y.co,\nB,not-an-email,\nC,,-5\nD,,\"$2,000\""));
    expect(r.missingName).toBe(false);
    expect(r.rows.map((x) => [x.line, x.fullName, x.estimatedValue])).toEqual([[2, "A", 1500.5], [6, "D", 2000]]);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5]);
  });
  it("requires a name column", () => {
    expect(readImportRows(parseCsv("Email\na@b.co")).missingName).toBe(true);
  });
});

describe("commission tiers", () => {
  it("accepts contiguous bands from 0", () => {
    expect(validateTiers([{ min: 0, max: 10000, rate: 5 }, { min: 10000, max: null, rate: 7.5 }])).toBeNull();
  });
  it("rejects gaps, open middle bands, bad rates and bad starts", () => {
    expect(validateTiers([])).toMatch(/at least one/);
    expect(validateTiers([{ min: 5, max: null, rate: 5 }])).toMatch(/start at 0/);
    expect(validateTiers([{ min: 0, max: 100, rate: 5 }, { min: 200, max: null, rate: 5 }])).toMatch(/must start where/);
    expect(validateTiers([{ min: 0, max: null, rate: 5 }, { min: 100, max: null, rate: 5 }])).toMatch(/open-ended/);
    expect(validateTiers([{ min: 0, max: null, rate: 101 }])).toMatch(/between 0 and 100/);
    expect(validateTiers([{ min: 0, max: 0, rate: 1 }])).toMatch(/more than/);
  });
  it("reads tier rows from a form and skips empty rows", () => {
    const form: Record<string, string> = { tierMin0: "0", tierMax0: "10,000", tierRate0: "5", tierMin1: "10000", tierMax1: "", tierRate1: "7" };
    const r = readTierRows((k) => form[k] ?? null);
    expect(r.error).toBeNull();
    expect(r.tiers).toEqual([{ min: 0, max: 10000, rate: 5 }, { min: 10000, max: null, rate: 7 }]);
    expect(readTierRows((k) => ({ tierMin0: "0" })[k] ?? null).error).toMatch(/rate/);
  });
});

describe("local date-times", () => {
  it("round-trips datetime-local values in the agency timezone", () => {
    const d = parseLocalDateTime("2026-12-15T09:30", "Africa/Johannesburg")!;
    expect(d.toISOString()).toBe("2026-12-15T07:30:00.000Z");
    expect(toLocalDateTimeInput(d, "Africa/Johannesburg")).toBe("2026-12-15T09:30");
    expect(parseLocalDateTime("2026-13-01T00:00")).toBeNull();
    expect(parseLocalDateTime("garbage")).toBeNull();
  });
});

import { detectImageType } from "@/lib/images";
describe("image type detection", () => {
  it("recognises PNG, JPEG and WebP by signature and rejects others", () => {
    expect(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(detectImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(detectImageType(new Uint8Array([]))).toBeNull();
  });
});
