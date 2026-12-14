import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { todayUtc } from "./lib/access";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, canonicalGetBody, verifySignature } from "./lib/hmac";

/**
 * n8n -> Convex endpoints. Every request is signed with N8N_TO_CONVEX_SECRET
 * (a different secret from the Convex -> n8n direction).
 */
const http = httpRouter();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function verify(request: Request, rawBody: string) {
  return await verifySignature({
    secret: process.env.N8N_TO_CONVEX_SECRET,
    rawBody,
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
  });
}

function unauthorized(reason: string) {
  // Don't echo details beyond a coarse reason; never echo the expected signature.
  console.warn(`Rejected n8n request: ${reason}`);
  return json({ error: "invalid signature", reason }, 401);
}

http.route({
  path: "/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const check = await verify(request, canonicalGetBody("GET", url.pathname));
    if (!check.ok) return unauthorized(check.reason);

    const today = todayUtc();
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { today });
    return json({ date: today, count: loans.length, loans });
  }),
});

http.route({
  path: "/n8n/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const check = await verify(request, rawBody);
    if (!check.ok) return unauthorized(check.reason);

    let body: { idempotencyKey?: unknown; status?: unknown; detail?: unknown };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return json({ error: "invalid JSON" }, 400);
    }
    if (typeof body.idempotencyKey !== "string" || (body.status !== "sent" && body.status !== "failed")) {
      return json({ error: "expected { idempotencyKey: string, status: 'sent' | 'failed', detail?: string }" }, 400);
    }

    const result = await ctx.runMutation(internal.automation.upsertReminderStatus, {
      idempotencyKey: body.idempotencyKey,
      status: body.status,
      detail: typeof body.detail === "string" ? body.detail : undefined,
    });
    return result.ok ? json(result) : json(result, 400);
  }),
});

http.route({
  path: "/n8n/error",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const check = await verify(request, rawBody);
    if (!check.ok) return unauthorized(check.reason);

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return json({ error: "invalid JSON" }, 400);
    }
    const str = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : undefined);
    const executionId = str(body.executionId, 100);
    const workflowName = str(body.workflowName, 200);
    const message = str(body.message, 500);
    if (!executionId || !workflowName || !message) {
      return json({ error: "expected { executionId, workflowName, message, nodeName? }" }, 400);
    }

    const result = await ctx.runMutation(internal.automation.recordWorkflowError, {
      executionId,
      workflowName,
      message,
      nodeName: str(body.nodeName, 200),
    });
    return json(result);
  }),
});

export default http;
