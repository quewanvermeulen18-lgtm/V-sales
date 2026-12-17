import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { base32Decode, totp } from "@/lib/auth/totp";
import { decryptSecret } from "@/lib/crypto";
import { resetRateLimits } from "@/lib/rate-limit";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";

process.env.INTEGRATION_ENCRYPTION_KEY ??= "1".repeat(64);

let currentUser: SessionUser | null = null;
const sessionsCreated: string[] = [];
const jar = new Map<string, string>();
vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => currentUser,
  requestMeta: async () => ({ ip: "127.0.0.1", userAgent: "vitest" }),
  createSession: async (userId: string) => {
    sessionsCreated.push(userId);
  },
  destroySession: async () => undefined,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    has: (n: string) => jar.has(n),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (o: string | { name: string }) => void jar.delete(typeof o === "string" ? o : o.name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`REDIRECT ${to}`), { redirectTo: to });
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const auth = await import("@/server/actions/auth");
const account = await import("@/server/actions/account");
const users = await import("@/server/actions/users");
const twoFactor = await import("@/server/two-factor");
const errorLog = await import("@/server/error-log");
const errorsAction = await import("@/server/actions/errors");

const PASSWORD = "Correct-Horse-9";
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};
async function redirectOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    const to = (e as { redirectTo?: string }).redirectTo;
    if (!to) throw e;
    return to;
  }
}
async function secretOf(userId: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  return decryptSecret(u.totpSecret!);
}

describe.skipIf(!hasTestDb)("Phase 7: two-step sign-in and error log", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let setter: Awaited<ReturnType<typeof makeUser>>;
  let manager: Awaited<ReturnType<typeof makeUser>>;

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "f7@test.dev");
    setter = await makeUser("APPOINTMENT_SETTER", "s7@test.dev");
    manager = await makeUser("SALES_MANAGER", "m7@test.dev");
    const hash = await hashPassword(PASSWORD);
    await prisma.user.updateMany({ data: { passwordHash: hash } });
  });
  beforeEach(() => {
    currentUser = null;
    jar.clear();
    sessionsCreated.length = 0;
    resetRateLimits();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("signs in with a password alone while two-step is off", async () => {
    const to = await redirectOf(auth.loginAction({}, fd({ email: "s7@test.dev", password: PASSWORD })));
    expect(to).toBe("/");
    expect(sessionsCreated).toEqual([setter.user.id]);
  });

  it("sets up two-step: a wrong code is refused, the right one turns it on and returns 10 recovery codes", async () => {
    currentUser = setter.session;
    await account.startTwoFactorSetupAction();
    const secret = await secretOf(setter.user.id);
    expect(base32Decode(secret)).toHaveLength(20);

    // Not on yet: password-only sign-in still works.
    let u = await prisma.user.findUniqueOrThrow({ where: { id: setter.user.id } });
    expect(u.totpEnabledAt).toBeNull();

    const bad = await account.confirmTwoFactorAction({}, fd({ code: "000000" === totp(secret) ? "111111" : "000000" }));
    expect(bad.fieldErrors?.code).toBeTruthy();

    const ok = await account.confirmTwoFactorAction({}, fd({ code: totp(secret) }));
    expect(ok.ok).toBe(true);
    const codes = ok.secret!.split("\n");
    expect(codes).toHaveLength(10);
    u = await prisma.user.findUniqueOrThrow({ where: { id: setter.user.id } });
    expect(u.totpEnabledAt).not.toBeNull();
    expect(u.recoveryCodes).toHaveLength(10);
    expect(u.recoveryCodes).not.toContain(codes[0]); // only hashes stored
    expect(u.totpSecret).not.toContain(secret); // encrypted at rest

    // Starting setup again can't overwrite the active secret.
    await account.startTwoFactorSetupAction();
    expect(await secretOf(setter.user.id)).toBe(secret);
    const audits = await prisma.auditLog.count({ where: { entityId: setter.user.id, action: "auth.two_factor_enabled" } });
    expect(audits).toBe(1);
  });

  it("requires the second step: password alone creates no session", async () => {
    const to = await redirectOf(auth.loginAction({}, fd({ email: "s7@test.dev", password: PASSWORD })));
    expect(to).toBe("/login/verify");
    expect(sessionsCreated).toEqual([]);
    expect(jar.get(twoFactor.CHALLENGE_COOKIE)).toBeTruthy();
    expect(await prisma.loginChallenge.count({ where: { userId: setter.user.id } })).toBe(1);
  });

  it("refuses a wrong code, then accepts a correct one once; the same code can't be replayed", async () => {
    const secret = await secretOf(setter.user.id);
    // Make sure the next code is fresh relative to the code used at setup.
    await prisma.user.update({ where: { id: setter.user.id }, data: { totpLastStep: null } });
    await redirectOf(auth.loginAction({}, fd({ email: "s7@test.dev", password: PASSWORD })));
    const wrong = await auth.verifyLoginAction({}, fd({ code: totp(secret) === "123456" ? "654321" : "123456" }));
    expect(wrong.error).toMatch(/4 tries left/);
    expect(sessionsCreated).toEqual([]);

    const code = totp(secret);
    const to = await redirectOf(auth.verifyLoginAction({}, fd({ code })));
    expect(to).toBe("/");
    expect(sessionsCreated).toEqual([setter.user.id]);
    expect(jar.has(twoFactor.CHALLENGE_COOKIE)).toBe(false);
    expect(await prisma.loginChallenge.count()).toBe(0);

    // Replay of the same code in a new sign-in is refused.
    await redirectOf(auth.loginAction({}, fd({ email: "s7@test.dev", password: PASSWORD })));
    const replay = await auth.verifyLoginAction({}, fd({ code }));
    expect(replay.error).toBeTruthy();
    expect(sessionsCreated).toEqual([setter.user.id]);
  });

  it("locks the step after 5 wrong codes and needs the password again", async () => {
    await redirectOf(auth.loginAction({}, fd({ email: "s7@test.dev", password: PASSWORD })));
    const secret = await secretOf(setter.user.id);
    const wrongCode = totp(secret) === "999999" ? "888888" : "999999";
    let last: Awaited<ReturnType<typeof auth.verifyLoginAction>> = {};
    for (let i = 0; i < 5; i++) last = await auth.verifyLoginAction({}, fd({ code: wrongCode }));
    expect(last.restart).toBe(true);
    expect(jar.has(twoFactor.CHALLENGE_COOKIE)).toBe(false);
    expect(await prisma.loginChallenge.count()).toBe(0);
  });

  it("expires the step after 5 minutes", async () => {
    const { token } = await twoFactor.createLoginChallenge(setter.user.id, new Date(Date.now() - 6 * 60 * 1000));
    const secret = await secretOf(setter.user.id);
    const r = await twoFactor.verifyLoginChallenge(token, totp(secret));
    expect(r).toMatchObject({ ok: false, reason: "expired" });
  });

  it("accepts each recovery code once", async () => {
    currentUser = setter.session;
    const secret = await secretOf(setter.user.id);
    await prisma.user.update({ where: { id: setter.user.id }, data: { totpLastStep: null } });
    const regen = await account.regenerateRecoveryCodesAction({}, fd({ password: PASSWORD, code: totp(secret) }));
    expect(regen.ok).toBe(true);
    const codes = regen.secret!.split("\n");
    currentUser = null;

    await redirectOf(auth.loginAction({}, fd({ email: "s7@test.dev", password: PASSWORD })));
    expect(await redirectOf(auth.verifyLoginAction({}, fd({ code: codes[0]! })))).toBe("/");
    const u = await prisma.user.findUniqueOrThrow({ where: { id: setter.user.id } });
    expect(u.recoveryCodes).toHaveLength(9);
    expect(await prisma.auditLog.count({ where: { entityId: setter.user.id, action: "auth.recovery_code_used" } })).toBe(1);

    await redirectOf(auth.loginAction({}, fd({ email: "s7@test.dev", password: PASSWORD })));
    const again = await auth.verifyLoginAction({}, fd({ code: codes[0]! }));
    expect(again.error).toBeTruthy();
  });

  it("only an authorised manager can reset someone's two-step, never the owner's or their own", async () => {
    // A setter can't.
    currentUser = setter.session;
    await expect(users.resetUserTwoFactorAction(fd({ userId: manager.user.id }))).rejects.toThrow(/permission/i);
    // A manager can't reset a founder (role hierarchy).
    await prisma.user.update({ where: { id: founder.user.id }, data: { totpEnabledAt: new Date(), totpSecret: "x" } });
    currentUser = manager.session;
    await expect(users.resetUserTwoFactorAction(fd({ userId: founder.user.id }))).rejects.toThrow();
    // Founder resets the setter.
    currentUser = founder.session;
    await expect(users.resetUserTwoFactorAction(fd({ userId: founder.user.id }))).rejects.toThrow(/own/);
    await prisma.session.create({ data: { tokenHash: "t7", userId: setter.user.id, expiresAt: new Date(Date.now() + 3600_000) } });
    await users.resetUserTwoFactorAction(fd({ userId: setter.user.id }));
    const u = await prisma.user.findUniqueOrThrow({ where: { id: setter.user.id } });
    expect(u.totpEnabledAt).toBeNull();
    expect(u.totpSecret).toBeNull();
    expect(u.recoveryCodes).toEqual([]);
    expect(await prisma.session.count({ where: { userId: setter.user.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { entityId: setter.user.id, action: "user.two_factor_reset" } })).toBe(1);
  });

  it("turns two-step off only with the password and a valid code", async () => {
    currentUser = manager.session;
    await account.startTwoFactorSetupAction();
    const secret = await secretOf(manager.user.id);
    await account.confirmTwoFactorAction({}, fd({ code: totp(secret) }));
    await prisma.user.update({ where: { id: manager.user.id }, data: { totpLastStep: null } });

    const badPw = await account.disableTwoFactorAction({}, fd({ password: "nope-nope-nope", code: totp(secret) }));
    expect(badPw.fieldErrors?.password).toBeTruthy();
    const badCode = await account.disableTwoFactorAction({}, fd({ password: PASSWORD, code: totp(secret) === "000000" ? "111111" : "000000" }));
    expect(badCode.fieldErrors?.code).toBeTruthy();
    const ok = await account.disableTwoFactorAction({}, fd({ password: PASSWORD, code: totp(secret) }));
    expect(ok.ok).toBe(true);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: manager.user.id } });
    expect(u.totpEnabledAt).toBeNull();
  });

  it("groups repeated errors, strips query strings, and reopens resolved ones", async () => {
    await errorLog.reportError({ kind: "render", error: new Error("Deal 12 missing"), path: "/deals/12?email=a@b.co" });
    await errorLog.reportError({ kind: "render", error: new Error("Deal 99 missing"), path: "/deals/99" });
    const rows = await prisma.errorEvent.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.count).toBe(2);
    expect(rows[0]!.path).toBe("/deals/99");

    // Only audit viewers can resolve.
    currentUser = setter.session;
    await expect(errorsAction.resolveErrorAction(fd({ id: rows[0]!.id }))).rejects.toThrow();
    currentUser = founder.session;
    await errorsAction.resolveErrorAction(fd({ id: rows[0]!.id }));
    expect((await prisma.errorEvent.findUniqueOrThrow({ where: { id: rows[0]!.id } })).resolvedAt).not.toBeNull();

    await errorLog.reportError({ kind: "render", error: new Error("Deal 5 missing") });
    const again = await prisma.errorEvent.findUniqueOrThrow({ where: { id: rows[0]!.id } });
    expect(again.resolvedAt).toBeNull();
    expect(again.count).toBe(3);
  });

  it("never lets reportError throw", async () => {
    await expect(errorLog.reportError({ kind: "x".repeat(10), error: "plain string" })).resolves.toBeUndefined();
  });
});
