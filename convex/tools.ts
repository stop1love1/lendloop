import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { categoryValidator, conditionValidator } from "./schema";
import { requireUser, getCurrentUser } from "./lib/auth";
import { canDeleteTool, canEditTool, cleanText, firstName, todayUtc } from "./lib/access";
import { enqueueNotification } from "./automation";

const MAX_TOOLS = 200;

async function approvedLoans(ctx: QueryCtx, toolId: Id<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .take(100);
}

function availabilityOf(loans: Doc<"loans">[], today: string) {
  const current = loans.find((l) => l.startDate <= today && today <= l.endDate);
  const upcoming = loans
    .filter((l) => l.startDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map((l) => ({ startDate: l.startDate, endDate: l.endDate }));
  return current
    ? { status: "on_loan" as const, until: current.endDate, upcoming }
    : { status: "available" as const, until: null, upcoming };
}

/**
 * PUBLIC (no auth): tools that are available today.
 * Returns ONLY name and category: no ids, owners, descriptions or dates.
 */
export const publicList = query({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();
    const tools = await ctx.db.query("tools").order("desc").take(MAX_TOOLS);
    const result: { name: string; category: Doc<"tools">["category"] }[] = [];
    for (const tool of tools) {
      const loans = await approvedLoans(ctx, tool._id);
      if (availabilityOf(loans, today).status === "available") {
        result.push({ name: tool.name, category: tool.category });
      }
    }
    return result;
  },
});

/** Signed-in: every tool with availability, optionally filtered by category. */
export const list = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const today = todayUtc();
    const tools = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", category))
          .order("desc")
          .take(MAX_TOOLS)
      : await ctx.db.query("tools").order("desc").take(MAX_TOOLS);

    return await Promise.all(
      tools.map(async (tool) => {
        const owner = await ctx.db.get(tool.ownerId);
        const availability = availabilityOf(await approvedLoans(ctx, tool._id), today);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          createdAt: tool.createdAt,
          // Signed-in neighbors see the owner's first name and badge, never their email.
          ownerFirstName: owner ? firstName(owner.name) : "Neighbor",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: tool.ownerId === me._id,
          availability,
        };
      }),
    );
  },
});

/** Signed-in: the caller's own listings. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const today = todayUtc();
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .take(MAX_TOOLS);
    return await Promise.all(
      tools.map(async (tool) => {
        const pending = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
          .take(50);
        return {
          ...tool,
          availability: availabilityOf(await approvedLoans(ctx, tool._id), today),
          pendingRequests: pending.length,
        };
      }),
    );
  },
});

const toolFields = {
  name: v.string(),
  category: categoryValidator,
  condition: conditionValidator,
  description: v.string(),
};

function cleanToolInput(args: { name: string; description: string }) {
  return {
    name: cleanText(args.name, "Name", 2, 80),
    description: cleanText(args.description, "Description", 0, 500),
  };
}

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const cleaned = cleanToolInput(args);
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      name: cleaned.name,
      category: args.category,
      condition: args.condition,
      description: cleaned.description,
      createdAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    if (!canEditTool(me, tool)) throw new ConvexError("You can only edit your own listings.");
    const cleaned = cleanToolInput(args);
    await ctx.db.patch(toolId, {
      name: cleaned.name,
      category: args.category,
      condition: args.condition,
      description: cleaned.description,
    });
  },
});

async function cancelOpenLoans(ctx: MutationCtx, toolId: Id<"tools">) {
  for (const status of ["pending", "approved"] as const) {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", status))
      .take(100);
    for (const loan of loans) {
      await ctx.db.patch(loan._id, { status: "cancelled", updatedAt: Date.now() });
      await enqueueNotification(ctx, loan._id, "cancelled", "borrower");
    }
  }
}

/** Owners delete their own listing; admins can remove any listing. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    if (!canDeleteTool(me, tool)) throw new ConvexError("You can only delete your own listings.");
    // Open requests and loans on a removed tool are cancelled and the borrower is notified.
    await cancelOpenLoans(ctx, toolId);
    await ctx.db.delete(toolId);
  },
});
