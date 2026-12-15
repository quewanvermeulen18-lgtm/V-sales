import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword, validatePasswordStrength, DUMMY_HASH } from "@/lib/auth/password";
import { generateSessionToken, hashSessionToken } from "@/lib/auth/tokens";
import { isLocked, nextLockState, MAX_FAILED_LOGINS, LOCKOUT_MS } from "@/lib/auth/lockout";
import { checkRateLimit, resetRateLimits } from "@/lib/rate-limit";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

describe("passwords", () => {
  it("rejects weak passwords", () => {
    expect(validatePasswordStrength("short")).toMatch(/12/);
    expect(validatePasswordStrength("alllowercaseletters")).toMatch(/three/);
    expect(validatePasswordStrength("Str0ng-Passphrase")).toBeNull();
  });
  it("hashes and verifies", async () => {
    const h = await hashPassword("Str0ng-Passphrase");
    expect(h).not.toContain("Str0ng");
    expect(await verifyPassword("Str0ng-Passphrase", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
  }, 20_000);
  it("has a valid dummy hash for timing protection", async () => {
    expect(await verifyPassword("anything", DUMMY_HASH)).toBe(false);
  }, 20_000);
});

describe("session tokens", () => {
  it("are random and only stored hashed", () => {
    const a = generateSessionToken();
    const b = generateSessionToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(hashSessionToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(a)).toBe(hashSessionToken(a));
  });
});

describe("account lockout", () => {
  it("locks after the maximum failed attempts", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    let state = { failedLoginCount: 0, lockedUntil: null as Date | null };
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) {
      state = nextLockState(state.failedLoginCount, now);
      expect(state.lockedUntil).toBeNull();
    }
    state = nextLockState(state.failedLoginCount, now);
    expect(state.lockedUntil?.getTime()).toBe(now.getTime() + LOCKOUT_MS);
    expect(isLocked(state.lockedUntil, now)).toBe(true);
    expect(isLocked(state.lockedUntil, new Date(now.getTime() + LOCKOUT_MS + 1))).toBe(false);
  });
});

describe("rate limiter", () => {
  it("blocks after the limit within a window", () => {
    resetRateLimits();
    for (let i = 0; i < 3; i++) expect(checkRateLimit("k", 3, 1000, 0)).toBe(true);
    expect(checkRateLimit("k", 3, 1000, 10)).toBe(false);
    expect(checkRateLimit("k", 3, 1000, 1001)).toBe(true);
  });
});

describe("credential encryption", () => {
  it("round-trips and detects tampering", () => {
    process.env.INTEGRATION_ENCRYPTION_KEY = "a".repeat(64);
    const enc = encryptSecret("sk-secret-123");
    expect(enc).not.toContain("sk-secret");
    expect(decryptSecret(enc)).toBe("sk-secret-123");
    const [iv, tag, data] = enc.split(".");
    const flipped = Buffer.from(data!, "base64");
    flipped[0] = flipped[0]! ^ 1;
    expect(() => decryptSecret([iv, tag, flipped.toString("base64")].join("."))).toThrow();
  });
  it("refuses a missing or malformed key", () => {
    process.env.INTEGRATION_ENCRYPTION_KEY = "short";
    expect(() => encryptSecret("x")).toThrow(/64 hex/);
  });
});
