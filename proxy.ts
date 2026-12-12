import { NextResponse, type NextRequest } from "next/server";
import { isOutletPath, toStorePath } from "./lib/section";
import { DEFAULT_REMEMBER_TTL_SECONDS, REMEMBER_COOKIE, SESSION_COOKIE, sessionCookieOptions } from "./lib/session-cookies";

// Sends visitors with no session cookie to /login before anything renders.
// This is only a fast, optimistic check: it does not prove the session is live. Expired or revoked sessions are still
// caught by requireSession() in the (app) layout and in each page.
//
// "Keep me logged in": the browser's copy of the cookies is renewed on each page visit, so they do not run out while
// the person keeps using the app. The server pushes its own expiry forward in getSession().
export function proxy(request: NextRequest) {
  // The page address, passed on so the app layout can check the person's menu settings for it (see SessionGate).
  // x-search carries the query string, so the layout can send someone to the other section's address without losing it.
  const withPath = () => {
    const headers = new Headers(request.headers);
    headers.set("x-pathname", request.nextUrl.pathname);
    headers.set("x-search", request.nextUrl.search);
    return headers;
  };
  // /outlet/... is the /store/... page under another address (see lib/section.ts): serve it from there, keep the address.
  const pass = () => {
    if (isOutletPath(request.nextUrl.pathname)) {
      const target = request.nextUrl.clone();
      target.pathname = toStorePath(request.nextUrl.pathname);
      return NextResponse.rewrite(target, { request: { headers: withPath() } });
    }
    return NextResponse.next({ request: { headers: withPath() } });
  };

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return NextResponse.redirect(new URL("/login", request.url));

  const response = pass();
  // Only on page reads: a POST may be the sign-out action, which is deleting these very cookies.
  if (request.method === "GET" && request.cookies.has(REMEMBER_COOKIE)) {
    const maxAge = Number(process.env.SESSION_REMEMBER_TTL_SECONDS) || DEFAULT_REMEMBER_TTL_SECONDS;
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(maxAge));
    response.cookies.set(REMEMBER_COOKIE, "1", sessionCookieOptions(maxAge));
  }
  return response;
}

// Only the signed-in app sections. /login, /api, the service worker, the manifest and static
// assets are not matched, so they stay reachable without a session.
export const config = {
  matcher: [
    "/dashboard/:path*",
    "/store/:path*",
    "/outlet/:path*",
    "/reports/:path*",
    "/admin/:path*",
    "/needs-attention/:path*",
    "/lab/:path*",
    "/profile/:path*",
    "/print/:path*",
  ],
};
