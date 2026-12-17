/**
 * The client IP as seen by our own reverse proxy. The left-most
 * X-Forwarded-For entry is whatever the browser sent, so it can't be trusted
 * for rate limits. We use X-Real-IP (set by Vercel / nginx) or count
 * TRUSTED_PROXY_HOPS entries from the right of X-Forwarded-For.
 */
export function clientIpFrom(h: { get(name: string): string | null }, trustedHops = Number(process.env.TRUSTED_PROXY_HOPS ?? 1)): string | null {
  const real = h.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  const chain = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!chain.length) return null;
  const hops = Number.isInteger(trustedHops) && trustedHops > 0 ? trustedHops : 1;
  return chain[Math.max(0, chain.length - hops)].slice(0, 64);
}
