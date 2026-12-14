import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalGetBody,
  hmacSha256Hex,
  signPayload,
  timingSafeEqual,
  verifySignature,
} from "../convex/lib/hmac";

const SECRET = "test-secret-not-real";
const BODY = JSON.stringify({ eventId: "evt_1", status: "approved" });
const NOW = 1_800_000_000;

describe("hmacSha256Hex", () => {
  it("matches Node's crypto implementation (what the n8n Code node uses)", async () => {
    const expected = createHmac("sha256", SECRET).update(`123.${BODY}`).digest("hex");
    expect(await hmacSha256Hex(SECRET, `123.${BODY}`)).toBe(expected);
  });
});

describe("signPayload", () => {
  it("signs `${timestamp}.${rawBody}` and returns the timestamp it used", async () => {
    const { timestamp, signature } = await signPayload(SECRET, BODY, NOW);
    expect(timestamp).toBe(String(NOW));
    expect(signature).toBe(createHmac("sha256", SECRET).update(`${NOW}.${BODY}`).digest("hex"));
  });

  it("refuses to sign without a secret", async () => {
    await expect(signPayload("", BODY, NOW)).rejects.toThrow(/not configured/);
  });
});

describe("verifySignature", () => {
  async function signed(overrides: Partial<Parameters<typeof verifySignature>[0]> = {}) {
    const { timestamp, signature } = await signPayload(SECRET, BODY, NOW);
    return verifySignature({ secret: SECRET, rawBody: BODY, timestamp, signature, nowSeconds: NOW, ...overrides });
  }

  it("accepts a valid signature", async () => {
    expect(await signed()).toEqual({ ok: true });
  });

  it("accepts uppercase hex and surrounding whitespace", async () => {
    const { signature } = await signPayload(SECRET, BODY, NOW);
    expect(await signed({ signature: ` ${signature.toUpperCase()} ` })).toEqual({ ok: true });
  });

  it("rejects a tampered body", async () => {
    expect(await signed({ rawBody: BODY.replace("approved", "declined") })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a signature made with another secret (directions use separate secrets)", async () => {
    const other = await signPayload("the-other-direction-secret", BODY, NOW);
    expect(await signed({ signature: other.signature })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects timestamps older than 5 minutes", async () => {
    expect(await signed({ nowSeconds: NOW + 301 })).toEqual({ ok: false, reason: "stale" });
    expect(await signed({ nowSeconds: NOW + 300 })).toEqual({ ok: true });
  });

  it("rejects timestamps too far in the future", async () => {
    expect(await signed({ nowSeconds: NOW - 301 })).toEqual({ ok: false, reason: "stale" });
  });

  it("rejects a re-signed timestamp swap (timestamp is part of the signed message)", async () => {
    expect(await signed({ timestamp: String(NOW + 1) })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects missing headers, malformed timestamps and a missing secret", async () => {
    expect(await signed({ signature: null })).toEqual({ ok: false, reason: "missing_headers" });
    expect(await signed({ timestamp: undefined })).toEqual({ ok: false, reason: "missing_headers" });
    expect(await signed({ timestamp: "12abc" })).toEqual({ ok: false, reason: "bad_timestamp" });
    expect(await signed({ secret: undefined })).toEqual({ ok: false, reason: "missing_secret" });
  });

  it("binds GET signatures to method and path", async () => {
    const body = canonicalGetBody("get", "/n8n/overdue-loans");
    expect(body).toBe("GET /n8n/overdue-loans");
    const { timestamp, signature } = await signPayload(SECRET, body, NOW);
    const other = canonicalGetBody("GET", "/n8n/other");
    expect(
      await verifySignature({ secret: SECRET, rawBody: other, timestamp, signature, nowSeconds: NOW }),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });
});

describe("timingSafeEqual", () => {
  it("compares equal and unequal strings, including different lengths", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
    expect(timingSafeEqual("", "")).toBe(true);
    expect(timingSafeEqual("", "a")).toBe(false);
  });
});
