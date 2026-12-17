import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  AUTH_COOKIE_NAME,
  DEVICE_COOKIE_NAME,
  verifyJwt,
} from "@/lib/auth/jwt";

function attachDeviceIdentifierIfMissing(
  request: NextRequest,
  response: NextResponse
) {
  if (!request.cookies.get(DEVICE_COOKIE_NAME)?.value) {
    response.cookies.set(DEVICE_COOKIE_NAME, crypto.randomUUID(), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  return response;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Always allow auth API endpoints
  if (pathname.startsWith("/api/auth")) {
    return attachDeviceIdentifierIfMissing(request, NextResponse.next());
  }

  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  const session = token ? await verifyJwt(token) : null;

  // Redirect already-authenticated users away from /login
  if (pathname === "/login") {
    if (session) {
      return attachDeviceIdentifierIfMissing(
        request,
        NextResponse.redirect(new URL("/", request.url))
      );
    }
    return attachDeviceIdentifierIfMissing(request, NextResponse.next());
  }

  // Require valid JWT cookie on protected API routes
  if (pathname.startsWith("/api/")) {
    if (!session) {
      return attachDeviceIdentifierIfMissing(
        request,
        NextResponse.json(
          { ok: false, error: "Unauthorized" },
          { status: 401 }
        )
      );
    }

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-user-id", String(session.sub));
    requestHeaders.set("x-user-email", session.email);

    return attachDeviceIdentifierIfMissing(
      request,
      NextResponse.next({ request: { headers: requestHeaders } })
    );
  }

  // Redirect unauthenticated users on page routes to /login
  if (!session) {
    const loginUrl = new URL("/login", request.url);
    return attachDeviceIdentifierIfMissing(
      request,
      NextResponse.redirect(loginUrl)
    );
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-user-id", String(session.sub));
  requestHeaders.set("x-user-email", session.email);

  return attachDeviceIdentifierIfMissing(
    request,
    NextResponse.next({ request: { headers: requestHeaders } })
  );
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
