import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic gate only: bounce requests without a session cookie to /login.
 * Real authentication and authorization happen on the server for every page
 * and action (src/lib/auth/guards.ts), so this is not a security boundary.
 */
// API routes below authenticate themselves (API key / cron secret), not with a session cookie.
const PUBLIC_PATHS = ["/login", "/api/health", "/api/v1", "/api/cron"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next();
  if (!request.cookies.has("vs_session")) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
