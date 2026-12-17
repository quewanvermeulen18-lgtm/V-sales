import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  hotp,
  otpauthUrl,
  totp,
  verifyTotp,
} from "@/lib/auth/totp";
import { clientIpFrom } from "@/lib/auth/client-ip";
import { buildCsp } from "@/proxy";
import { fingerprintError, normaliseMessage } from "@/server/error-log";

// RFC 6238 appendix B test secret (ASCII "12345678901234567890"), SHA-1.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP (RFC 6238)", () => {
  it("round-trips base32", () => {
    const buf = Buffer.from([0, 1, 2, 250, 255, 7, 9]);
    expect(base32Decode(base32Encode(buf)).equals(buf)).toBe(true);
    expect(base32Encode(Buffer.from("12345678901234567890"))).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });

  it("matches the RFC test vectors (last 6 digits)", () => {
    expect(totp(RFC_SECRET, new Date(59_000))).toBe("287082");
    expect(totp(RFC_SECRET, new Date(1111111109_000))).toBe("081804");
    expect(totp(RFC_SECRET, new Date(1234567890_000))).toBe("005924");
    expect(totp(RFC_SECRET, new Date(2000000000_000))).toBe("279037");
    expect(hotp(RFC_SECRET, 0)).toBe("755224"); // RFC 4226
  });

  it("accepts ±1 step for clock drift, not more", () => {
    const at = new Date(1234567890_000);
    const prev = totp(RFC_SECRET, new Date(at.getTime() - 30_000));
    const old = totp(RFC_SECRET, new Date(at.getTime() - 90_000));
    expect(verifyTotp(RFC_SECRET, prev, at)).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, old, at)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "12345", at)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", at)).toBeNull();
  });

  it("rejects a code whose step was already used (replay)", () => {
    const at = new Date(1234567890_000);
    const code = totp(RFC_SECRET, at);
    const step = verifyTotp(RFC_SECRET, code, at);
    expect(step).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, code, at, step)).toBeNull();
  });

  it("makes random 160-bit secrets and a scannable otpauth URL", () => {
    const s = generateTotpSecret();
    expect(base32Decode(s)).toHaveLength(20);
    expect(s).not.toBe(generateTotpSecret());
    const url = otpauthUrl(s, "a@b.co");
    expect(url).toMatch(/^otpauth:\/\/totp\/V%20Sales%3Aa%40b\.co\?secret=/);
    expect(url).toContain("issuer=V+Sales");
  });
});

describe("recovery codes", () => {
  it("are unique, readable and usable once", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    const hashes = codes.map(hashRecoveryCode);
    const left = consumeRecoveryCode(hashes, codes[3]!.toLowerCase().replace(/-/g, " "));
    expect(left).toHaveLength(9);
    expect(consumeRecoveryCode(left!, codes[3]!)).toBeNull();
    expect(consumeRecoveryCode(hashes, "AAAA-BBBB-CCCC")).toBeNull();
  });
});

describe("client IP", () => {
  const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
  it("prefers X-Real-IP", () => {
    expect(clientIpFrom(h({ "x-real-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1" }))).toBe("9.9.9.9");
  });
  it("ignores spoofed left-most X-Forwarded-For entries", () => {
    expect(clientIpFrom(h({ "x-forwarded-for": "6.6.6.6, 2.2.2.2" }), 1)).toBe("2.2.2.2");
    expect(clientIpFrom(h({ "x-forwarded-for": "6.6.6.6, 2.2.2.2, 10.0.0.1" }), 2)).toBe("2.2.2.2");
    expect(clientIpFrom(h({}))).toBeNull();
  });
});

describe("content security policy", () => {
  it("allows only nonce scripts in production", () => {
    const csp = buildCsp("abc123", false);
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(buildCsp("x", true)).toContain("'unsafe-eval'");
  });
});

describe("error grouping", () => {
  it("groups errors that differ only by ids and numbers", () => {
    expect(normaliseMessage("Deal cm4abcdefghijklmnopqrstuv not found after 30 ms")).toBe("Deal <id> not found after <n> ms");
    const a = fingerprintError("action", "Lead 12 failed", "Error\n    at fn (/app/x.js:10:5)");
    const b = fingerprintError("action", "Lead 99 failed", "Error\n    at fn (/app/x.js:12:9)");
    const c = fingerprintError("render", "Lead 99 failed", "Error\n    at fn (/app/x.js:12:9)");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
