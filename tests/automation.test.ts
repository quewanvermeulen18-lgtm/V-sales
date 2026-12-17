import { describe, expect, it } from "vitest";
import { AUTOMATIONS, dayKey, isMonday, lastWeekRange, outcomeOverdue, pickLeastLoaded, yesterdayRange } from "@/lib/automation";
import { API_SCOPE_KEYS, generateApiKey, hashApiKey, isApiScope, readApiKey, secretEquals } from "@/lib/api-keys";

const TZ = "Africa/Johannesburg";

describe("automation calendar helpers", () => {
  it("uses the agency day, not UTC", () => {
    // 23:30 UTC on the 16th is 01:30 on the 17th in Johannesburg.
    expect(dayKey(new Date("2026-12-16T23:30:00Z"), TZ)).toBe("2026-12-17");
  });
  it("finds yesterday in the agency timezone", () => {
    const r = yesterdayRange(new Date("2026-12-17T08:00:00Z"), TZ);
    expect(r.start.toISOString()).toBe("2026-12-15T22:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-16T22:00:00.000Z");
  });
  it("finds last Monday-to-Sunday week", () => {
    // Thursday 17 Dec 2026 → week of Mon 7 Dec to Sun 13 Dec.
    const r = lastWeekRange(new Date("2026-12-17T08:00:00Z"), TZ);
    expect(r.start.toISOString()).toBe("2026-12-06T22:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-13T22:00:00.000Z");
    // On a Monday, "last week" is the week that just ended.
    const m = lastWeekRange(new Date("2026-12-14T06:00:00Z"), TZ);
    expect(m.end.toISOString()).toBe("2026-12-13T22:00:00.000Z");
    expect(isMonday(new Date("2026-12-14T06:00:00Z"), TZ)).toBe(true);
    expect(isMonday(new Date("2026-12-13T21:00:00Z"), TZ)).toBe(false); // 23:00 Sunday local
  });
  it("only asks for an outcome an hour after the call should have ended", () => {
    const at = new Date("2026-12-17T08:00:00Z");
    expect(outcomeOverdue(at, 30, new Date("2026-12-17T09:29:00Z"))).toBe(false);
    expect(outcomeOverdue(at, 30, new Date("2026-12-17T09:30:00Z"))).toBe(true);
  });
  it("assigns to the least loaded person, first one on ties", () => {
    expect(pickLeastLoaded([{ id: "a", openLeads: 3 }, { id: "b", openLeads: 1 }, { id: "c", openLeads: 1 }])!.id).toBe("b");
    expect(pickLeastLoaded([])).toBeNull();
  });
  it("starts every record-changing automation switched off except derived records", () => {
    const keys = new Set(AUTOMATIONS.map((a) => a.key));
    expect(keys.size).toBe(AUTOMATIONS.length);
    expect(AUTOMATIONS.find((a) => a.key === "lead-auto-assign")!.defaultEnabled).toBe(false);
  });
});

describe("API keys", () => {
  it("generates unique keys and stores only a hash", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.key).not.toBe(b.key);
    expect(a.key.startsWith("vsk_")).toBe(true);
    expect(a.hash).toBe(hashApiKey(a.key));
    expect(a.hash).not.toContain(a.key.slice(4));
    expect(a.key.startsWith(a.prefix)).toBe(true);
  });
  it("reads a key from Bearer or X-Api-Key, rejects anything else", () => {
    const { key } = generateApiKey();
    expect(readApiKey(new Headers({ authorization: `Bearer ${key}` }))).toBe(key);
    expect(readApiKey(new Headers({ "x-api-key": key }))).toBe(key);
    expect(readApiKey(new Headers({ authorization: "Bearer nope" }))).toBeNull();
    expect(readApiKey(new Headers({ authorization: `Basic ${key}` }))).toBeNull();
    expect(readApiKey(new Headers())).toBeNull();
  });
  it("compares secrets safely", () => {
    expect(secretEquals("abc", "abc")).toBe(true);
    expect(secretEquals("abc", "abd")).toBe(false);
    expect(secretEquals(null, "abc")).toBe(false);
    expect(secretEquals("abc", "")).toBe(false);
  });
  it("knows its scopes", () => {
    expect(API_SCOPE_KEYS).toContain("leads:write");
    expect(isApiScope("leads:write")).toBe(true);
    expect(isApiScope("admin")).toBe(false);
  });
});
