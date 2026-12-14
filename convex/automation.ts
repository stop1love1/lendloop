import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { firstName, isValidDate } from "./lib/access";
import { requireAdmin } from "./lib/auth";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, signPayload } from "./lib/hmac";
import { backoffDelayMs, shouldRetry } from "./lib/retry";

type LoanStatus = Doc<"loans">["status"];
type RecipientRole = "lender" | "borrower";

// ---------------------------------------------------------------------------
// Notifications (Convex -> n8n)
// ---------------------------------------------------------------------------

/**
 * Called inside a loan mutation, in the same transaction as the status change:
 * records one notification event (idempotent by key) and schedules delivery.
 */
export async function enqueueNotification(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  status: LoanStatus,
  recipientRole: RecipientRole,
): Promise<Id<"automationEvents">> {
  const eventType = status === "pending" ? "loan.requested" : `loan.${status}`;
  const idempotencyKey = `notify:${loanId}:${status}`;

  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", idempotencyKey))
    .unique();
  if (existing) return existing._id;

  const now = Date.now();
  const eventId = await ctx.db.insert("automationEvents", {
    loanId,
    kind: "notification",
    status: "pending",
    idempotencyKey,
    eventType,
    recipientRole,
    detail: `${eventType} → ${recipientRole}`,
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliverNotification, { eventId });
  return eventId;
}

/** Builds the minimal payload n8n needs. Returns null when nothing is left to send. */
export const notificationPayload = internalQuery({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get(eventId);
    if (!event || event.kind !== "notification") return null;
    if (event.status === "delivered" || event.status === "failed") return null;
    if (!event.loanId || !event.recipientRole) return null;

    const loan = await ctx.db.get(event.loanId);
    if (!loan) return null;
    const recipient = await ctx.db.get(event.recipientRole === "lender" ? loan.lenderId : loan.borrowerId);
    if (!recipient) return null;

    return {
      attempt: event.attempts + 1,
      payload: {
        // Same id on every retry so n8n can dedupe.
        eventId: event._id,
        eventType: event.eventType ?? "loan.updated",
        recipient: { firstName: firstName(recipient.name), email: recipient.email },
        toolName: loan.toolName,
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
      },
    };
  },
});

/** Sends one signed webhook attempt. Retries are scheduled by recordAttempt. */
export const deliverNotification = internalAction({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const data = await ctx.runQuery(internal.automation.notificationPayload, { eventId });
    if (!data) return;

    const url = process.env.N8N_WEBHOOK_URL;
    const secret = process.env.CONVEX_TO_N8N_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.automation.recordAttempt, {
        eventId,
        ok: false,
        error: "N8N_WEBHOOK_URL or CONVEX_TO_N8N_SECRET is not set in the Convex environment",
        retryable: false,
      });
      return;
    }

    const rawBody = JSON.stringify(data.payload);
    const { timestamp, signature } = await signPayload(secret, rawBody);

    let ok = false;
    let httpStatus: number | undefined;
    let error: string | undefined;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signature,
        },
        body: rawBody,
        signal: AbortSignal.timeout(10_000),
      });
      httpStatus = res.status;
      ok = res.ok;
      if (!ok) error = `n8n responded ${res.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }

    await ctx.runMutation(internal.automation.recordAttempt, { eventId, ok, httpStatus, error });
  },
});

/** Records an attempt and, on a retryable failure, schedules the next one with backoff. */
export const recordAttempt = internalMutation({
  args: {
    eventId: v.id("automationEvents"),
    ok: v.boolean(),
    httpStatus: v.optional(v.number()),
    error: v.optional(v.string()),
    retryable: v.optional(v.boolean()),
  },
  handler: async (ctx, { eventId, ok, httpStatus, error, retryable }) => {
    const event = await ctx.db.get(eventId);
    if (!event) return;
    const attempt = event.attempts + 1;
    const now = Date.now();

    await ctx.db.insert("deliveryAttempts", { eventId, attempt, ok, httpStatus, error, at: now });

    if (ok) {
      await ctx.db.patch(eventId, {
        attempts: attempt,
        status: "delivered",
        detail: `${event.eventType} delivered (attempt ${attempt})`,
        updatedAt: now,
      });
      return;
    }

    if (retryable !== false && shouldRetry(attempt, httpStatus)) {
      const delay = backoffDelayMs(attempt);
      await ctx.db.patch(eventId, {
        attempts: attempt,
        status: "retrying",
        detail: `Attempt ${attempt} failed (${error ?? "unknown error"}); retrying in ${Math.round(delay / 1000)}s`,
        updatedAt: now,
      });
      await ctx.scheduler.runAfter(delay, internal.automation.deliverNotification, { eventId });
      return;
    }

    await ctx.db.patch(eventId, {
      attempts: attempt,
      status: "failed",
      detail: `Gave up after attempt ${attempt}: ${error ?? "unknown error"}`,
      updatedAt: now,
    });
  },
});

// ---------------------------------------------------------------------------
// Overdue reminders (n8n -> Convex), called from http.ts after signature checks
// ---------------------------------------------------------------------------

export function reminderKey(loanId: string, date: string): string {
  return `reminder:${loanId}:${date}`;
}

/** Approved loans past their end date that have not been reminded today. Minimal fields only. */
export const overdueLoans = internalQuery({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(200);

    const result = [];
    for (const loan of loans) {
      const key = reminderKey(loan._id, today);
      const already = await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", key))
        .unique();
      if (already?.status === "sent") continue;

      const borrower = await ctx.db.get(loan.borrowerId);
      if (!borrower) continue;
      result.push({
        loanId: loan._id,
        idempotencyKey: key,
        borrowerFirstName: firstName(borrower.name),
        borrowerEmail: borrower.email,
        toolName: loan.toolName,
        endDate: loan.endDate,
      });
    }
    return result;
  },
});

/** Idempotent write-back: upsert by idempotencyKey, so retries never create duplicates. */
export const upsertReminderStatus = internalMutation({
  args: {
    idempotencyKey: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { idempotencyKey, status, detail }) => {
    const match = /^reminder:([^:]+):(\d{4}-\d{2}-\d{2})$/.exec(idempotencyKey);
    if (!match || !isValidDate(match[2])) return { ok: false as const, error: "bad idempotencyKey" };
    const loanId = ctx.db.normalizeId("loans", match[1]);
    if (!loanId || !(await ctx.db.get(loanId))) return { ok: false as const, error: "unknown loan" };

    const now = Date.now();
    const text = (detail ?? `Reminder ${status}`).slice(0, 300);
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();

    if (existing) {
      // Never downgrade a reminder that was already sent.
      if (existing.status !== "sent") {
        await ctx.db.patch(existing._id, { status, detail: text, attempts: existing.attempts + 1, updatedAt: now });
      }
      return { ok: true as const, result: "updated" as const };
    }

    await ctx.db.insert("automationEvents", {
      loanId,
      kind: "reminder",
      status,
      idempotencyKey,
      detail: text,
      attempts: 1,
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true as const, result: "created" as const };
  },
});

/** n8n Error Trigger workflow reports a failed execution here. Idempotent per execution. */
export const recordWorkflowError = internalMutation({
  args: {
    executionId: v.string(),
    workflowName: v.string(),
    nodeName: v.optional(v.string()),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    const idempotencyKey = `error:${args.executionId}`;
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    if (existing) return { ok: true as const, result: "duplicate" as const };

    const now = Date.now();
    const detail = `${args.workflowName}${args.nodeName ? ` › ${args.nodeName}` : ""}: ${args.message}`;
    await ctx.db.insert("automationEvents", {
      kind: "error",
      status: "failed",
      idempotencyKey,
      detail: detail.slice(0, 500),
      attempts: 1,
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true as const, result: "created" as const };
  },
});

// ---------------------------------------------------------------------------
// Read models for the app
// ---------------------------------------------------------------------------

export type ActivityItem = {
  kind: Doc<"automationEvents">["kind"];
  status: Doc<"automationEvents">["status"];
  eventType: string | null;
  detail: string;
  updatedAt: number;
};

/** Latest automation events for a loan (shown as "Reminder sent 2 days ago"). */
export async function activityForLoan(ctx: QueryCtx, loanId: Id<"loans">, limit = 3): Promise<ActivityItem[]> {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(20);
  return events
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
    .map((e) => ({
      kind: e.kind,
      status: e.status,
      eventType: e.eventType ?? null,
      detail: e.detail,
      updatedAt: e.updatedAt,
    }));
}

/** Admin: recent failures (failed deliveries, failed reminders, n8n workflow errors). */
export const recentFailures = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failed = await ctx.db
      .query("automationEvents")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(25);
    const retrying = await ctx.db
      .query("automationEvents")
      .withIndex("by_status", (q) => q.eq("status", "retrying"))
      .order("desc")
      .take(25);
    return [...failed, ...retrying]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30)
      .map((e) => ({
        _id: e._id,
        kind: e.kind,
        status: e.status,
        detail: e.detail,
        attempts: e.attempts,
        loanId: e.loanId ?? null,
        updatedAt: e.updatedAt,
      }));
  },
});
