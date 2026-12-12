import { NextResponse, type NextRequest } from "next/server";
import { isOutletPath, toStorePath } from "./lib/section";

// Sends visitors with no session cookie to /login before anything renders.
// This is only a fast, optimistic check: it does not prove the token is valid. Expired or revoked
// tokens are still caught by requireSession() in the (app) layout and in each page.
//
// "Keep me logged in": when the access cookie has expired but the person ticked the box at login, the
// refresh cookie is traded here for a new access token (and a new refresh token, which Supabase rotates),
// so the request carries on as if nothing happened. If the trade fails, they go to /login.
const ACCESS_COOKIE = "ct-access";
const REFRESH_COOKIE = "ct-refresh";
const REMEMBER_DAYS = 30;

type Refreshed = { access_token: string; refresh_token?: string; expires_in?: number };

async function refresh(refreshToken: string): Promise<Refreshed | null> {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const apikey = process.env.SUPABASE_ANON_KEY;
  if (!url || !apikey) return null;
  try {
    const res = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Refreshed;
    return data.access_token ? data : null;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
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
  if (request.cookies.has(ACCESS_COOKIE)) return pass();

  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  const renewed = refreshToken ? await refresh(refreshToken) : null;
  if (!renewed) {
    const response = NextResponse.redirect(new URL("/login", request.url));
    if (refreshToken) response.cookies.delete(REFRESH_COOKIE);
    return response;
  }

  // Let this request's pages see the new access token, then hand the browser the new cookies.
  request.cookies.set(ACCESS_COOKIE, renewed.access_token);
  const response = pass();
  const secure = process.env.NODE_ENV === "production";
  response.cookies.set(ACCESS_COOKIE, renewed.access_token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: renewed.expires_in ?? 3600,
  });
  if (renewed.refresh_token) {
    response.cookies.set(REFRESH_COOKIE, renewed.refresh_token, {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: REMEMBER_DAYS * 24 * 60 * 60,
    });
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
