import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { activityForLoan, enqueueNotification } from "./automation";
import { getCurrentUser, requireAdmin, requireUser } from "./lib/auth";
import {
  canRequestTool,
  checkLoanAction,
  findOverlap,
  firstName,
  todayUtc,
  validateDateRange,
  type LoanAction,
} from "./lib/access";

const MAX_LOANS = 200;

async function approvedLoansFor(ctx: QueryCtx, toolId: Id<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .take(100);
}

/** Borrow request for a date range. */
export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Tool not found.");

    const allowed = canRequestTool(me, tool);
    if (!allowed.ok) throw new ConvexError(allowed.reason);

    const range = validateDateRange(startDate, endDate, todayUtc());
    if (!range.ok) throw new ConvexError(range.reason);

    const clash = findOverlap(startDate, endDate, await approvedLoansFor(ctx, toolId));
    if (clash) {
      throw new ConvexError(`Already lent out from ${clash.startDate} to ${clash.endDate}. Pick other dates.`);
    }

    // One open request per borrower per tool keeps the lender's inbox tidy.
    const myPending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .take(100);
    if (myPending.some((l) => l.borrowerId === me._id)) {
      throw new ConvexError("You already have a pending request for this tool.");
    }

    const now = Date.now();
    const loanId = await ctx.db.insert("loans", {
      toolId,
      toolName: tool.name,
      borrowerId: me._id,
      lenderId: tool.ownerId,
      startDate,
      endDate,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    });
    await enqueueNotification(ctx, loanId, "pending", "lender");
    return loanId;
  },
});

async function transition(ctx: MutationCtx, loanId: Id<"loans">, action: LoanAction) {
  const me = await requireUser(ctx);
  const loan = await ctx.db.get(loanId);
  if (!loan) throw new ConvexError("Loan not found.");

  const check = checkLoanAction(me, loan, action);
  if (!check.ok) throw new ConvexError(check.reason);

  if (action === "approve") {
    // Re-check overlap at approval time: another request may have been approved meanwhile.
    const clash = findOverlap(loan.startDate, loan.endDate, await approvedLoansFor(ctx, loan.toolId));
    if (clash) throw new ConvexError(`Overlaps an approved loan (${clash.startDate} to ${clash.endDate}).`);
  }

  await ctx.db.patch(loanId, { status: check.next, updatedAt: Date.now() });
  // Notify the other party.
  await enqueueNotification(ctx, loanId, check.next, action === "cancel" ? "lender" : "borrower");
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: (ctx, { loanId }) => transition(ctx, loanId, "approve"),
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: (ctx, { loanId }) => transition(ctx, loanId, "decline"),
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: (ctx, { loanId }) => transition(ctx, loanId, "cancel"),
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: (ctx, { loanId }) => transition(ctx, loanId, "return"),
});

// ---------- read models ----------

async function present(ctx: QueryCtx, loan: Doc<"loans">, viewer: "borrower" | "lender" | "admin") {
  const today = todayUtc();
  const counterpartId = viewer === "borrower" ? loan.lenderId : loan.borrowerId;
  const counterpart = await ctx.db.get(counterpartId);
  const lender = viewer === "borrower" ? counterpart : await ctx.db.get(loan.lenderId);
  return {
    _id: loan._id,
    toolId: loan.toolId,
    toolName: loan.toolName,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    createdAt: loan.createdAt,
    updatedAt: loan.updatedAt,
    overdue: loan.status === "approved" && loan.endDate < today,
    // Parties only see each other's first name.
    counterpartName: counterpart ? firstName(counterpart.name) : "Former member",
    lenderTrusted: lender?.trustedLender ?? false,
    activity: await activityForLoan(ctx, loan._id),
  };
}

/** Loans the caller asked to borrow. */
export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(MAX_LOANS);
    return await Promise.all(loans.map((l) => present(ctx, l, "borrower")));
  },
});

/** Requests on the caller's tools. */
export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_lender", (q) => q.eq("lenderId", me._id))
      .order("desc")
      .take(MAX_LOANS);
    return await Promise.all(loans.map((l) => present(ctx, l, "lender")));
  },
});

/** Admin: every loan, with both parties. */
export const all = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(MAX_LOANS);
    return await Promise.all(
      loans.map(async (l) => {
        const [borrower, lender] = await Promise.all([ctx.db.get(l.borrowerId), ctx.db.get(l.lenderId)]);
        return {
          ...(await present(ctx, l, "admin")),
          borrowerName: borrower?.name ?? "Former member",
          lenderName: lender?.name ?? "Former member",
        };
      }),
    );
  },
});
