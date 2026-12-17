import type { JwtPayload } from "@/interface";

export const AUTH_COOKIE_NAME = "hina_auth";
export const DEVICE_COOKIE_NAME = "hina_uid";
export const JWT_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function getJwtSecret(): string {
  return (
    process.env.JWT_SECRET ||
    process.env.AUTH_SECRET ||
    "hina-local-dev-jwt-secret-change-in-env"
  );
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(getJwtSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usage
  );
}

/**
 * Signs an HS256 JWT using Web Crypto (`crypto.subtle`) so it works in
 * both Next.js Proxy (`proxy.ts`) and Route Handlers.
 */
export async function signJwt(
  data: { sub: number; email: string; name: string },
  ttlSeconds = JWT_TTL_SECONDS
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: JwtPayload = {
    sub: data.sub,
    email: data.email,
    name: data.name,
    iat: now,
    exp: now + ttlSeconds,
  };

  const headerPart = toBase64Url(
    encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  );
  const payloadPart = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerPart}.${payloadPart}`;

  const key = await importHmacKey(["sign"]);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(signingInput)
  );

  return `${signingInput}.${toBase64Url(new Uint8Array(signature))}`;
}

/**
 * Verifies an HS256 JWT signature and expiration timestamp.
 */
export async function verifyJwt(token: string): Promise<JwtPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [headerPart, payloadPart, signaturePart] = parts;
    const signingInput = `${headerPart}.${payloadPart}`;

    const key = await importHmacKey(["verify"]);
    const signatureBytes = fromBase64Url(signaturePart);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBytes.buffer.slice(
        signatureBytes.byteOffset,
        signatureBytes.byteOffset + signatureBytes.byteLength
      ) as ArrayBuffer,
      encoder.encode(signingInput)
    );

    if (!valid) return null;

    const payload = JSON.parse(
      decoder.decode(fromBase64Url(payloadPart))
    ) as JwtPayload;

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.sub !== "number" || typeof payload.exp !== "number") {
      return null;
    }
    if (payload.exp <= now) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
