import { cookies } from "next/headers";
import type { AuthUser } from "@/interface";
import { prisma } from "@/lib/db";
import { AUTH_COOKIE_NAME, JWT_TTL_SECONDS, verifyJwt } from "./jwt";

export function authCookieOptions(maxAge = JWT_TTL_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge,
  };
}

/**
 * Reads and verifies the `hina_auth` JWT cookie for the current request.
 */
export async function getSessionUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value;
  if (!token) return null;

  const payload = await verifyJwt(token);
  if (!payload) return null;

  // A valid JWT can outlive a local database reset or account deletion. Treat
  // it as signed out before its user ID reaches user-scoped database queries.
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, email: true, name: true },
  });
  if (!user) return null;

  return {
    id: user.id,
    email: user.email,
    name: user.name,
  };
}
