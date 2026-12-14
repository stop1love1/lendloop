/**
 * HMAC-SHA256 request signing shared by every Convex <-> n8n call.
 *
 * Signed message: `${timestamp}.${rawBody}`
 *   - timestamp: unix seconds, sent as X-LendLoop-Timestamp
 *   - rawBody:   the exact bytes of the request body. For GET requests (no body)
 *                the canonical body is `${METHOD} ${pathname}` so a signature
 *                cannot be replayed against another endpoint.
 * Signature: lowercase hex, sent as X-LendLoop-Signature.
 *
 * Uses Web Crypto only, so it runs unchanged in the Convex runtime and in Node (tests).
 */

export const TIMESTAMP_HEADER = "X-LendLoop-Timestamp";
export const SIGNATURE_HEADER = "X-LendLoop-Signature";
export const MAX_SKEW_SECONDS = 5 * 60;

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return toHex(sig);
}

/** Compare two strings without short-circuiting on the first differing character. */
export function timingSafeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function canonicalGetBody(method: string, pathname: string): string {
  return `${method.toUpperCase()} ${pathname}`;
}

export async function signPayload(
  secret: string,
  rawBody: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<{ timestamp: string; signature: string }> {
  if (!secret) throw new Error("Signing secret is not configured");
  const ts = String(timestamp);
  return { timestamp: ts, signature: await hmacSha256Hex(secret, `${ts}.${rawBody}`) };
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing_secret" | "missing_headers" | "bad_timestamp" | "stale" | "bad_signature" };

export async function verifySignature(opts: {
  secret: string | undefined;
  rawBody: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  nowSeconds?: number;
  maxSkewSeconds?: number;
}): Promise<VerifyResult> {
  const { secret, rawBody, timestamp, signature } = opts;
  if (!secret) return { ok: false, reason: "missing_secret" };
  if (!timestamp || !signature) return { ok: false, reason: "missing_headers" };
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: "bad_timestamp" };

  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxSkew = opts.maxSkewSeconds ?? MAX_SKEW_SECONDS;
  // Reject old requests, and requests "from the future" beyond the same window.
  if (Math.abs(now - Number(timestamp)) > maxSkew) return { ok: false, reason: "stale" };

  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  if (!timingSafeEqual(expected, signature.trim().toLowerCase())) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}
