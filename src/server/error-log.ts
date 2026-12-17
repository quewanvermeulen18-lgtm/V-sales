import "server-only";
import { createHash } from "node:crypto";
import { after } from "next/server";
import { db } from "@/lib/db";

/**
 * A small, free, self-hosted error log: server errors are grouped by a
 * fingerprint (kind + normalised message + top stack frame) and counted, so a
 * repeating fault is one row. Shown to admins under System → Error log.
 * Request headers, cookies and form data are never stored.
 */
export interface ErrorReport {
  kind: string; // render | route | action | proxy | job
  error: unknown;
  path?: string | null;
  context?: string;
}

export function normaliseMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\bc[a-z0-9]{24}\b/g, "<id>")
    .replace(/\d+/g, "<n>")
    .slice(0, 300);
}

function topFrame(stack: string | undefined): string {
  if (!stack) return "";
  const line = stack.split("\n").find((l) => l.trim().startsWith("at "));
  return (line ?? "").replace(/:\d+:\d+\)?$/, "").trim();
}

export function fingerprintError(kind: string, message: string, stack?: string): string {
  return createHash("sha256").update(`${kind}|${normaliseMessage(message)}|${topFrame(stack)}`).digest("hex").slice(0, 40);
}

/** Records an error. Never throws: logging must not break the request. */
export async function reportError({ kind, error, path, context }: ErrorReport): Promise<void> {
  try {
    const err = error instanceof Error ? error : new Error(String(error));
    const message = `${context ? `${context}: ` : ""}${err.message || err.name}`.slice(0, 1000);
    const stack = err.stack?.slice(0, 4000);
    const digest = typeof error === "object" && error !== null && "digest" in error ? String((error as { digest: unknown }).digest).slice(0, 100) : null;
    const cleanPath = path ? path.split("?")[0].slice(0, 300) : null; // drop query strings (may carry personal data)
    const fingerprint = fingerprintError(kind, message, stack);
    const now = new Date();
    await db.errorEvent.upsert({
      where: { fingerprint },
      create: { fingerprint, kind, message, stack, path: cleanPath, digest, firstSeenAt: now, lastSeenAt: now },
      update: { count: { increment: 1 }, lastSeenAt: now, resolvedAt: null, path: cleanPath ?? undefined, digest: digest ?? undefined },
    });
  } catch (e) {
    console.error("[error-log] could not record error", e);
  }
}

/** For catch blocks in server actions and jobs: logs to the console and the error log without delaying the response. */
export function logServerError(kind: string, what: string, error: unknown): void {
  console.error(`${what} failed`, error);
  const task = () => reportError({ kind, error, context: what });
  try {
    // `after` keeps serverless functions alive until the write finishes.
    after(task);
  } catch {
    void task(); // outside a request (scripts, tests)
  }
}
