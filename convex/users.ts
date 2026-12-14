import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { roleValidator } from "./schema";
import { getCurrentUser, requireAdmin, upsertCurrentUser } from "./lib/auth";

/** Called by the client once after sign-in: creates the user record on first visit. */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await upsertCurrentUser(ctx);
    return user._id;
  },
});

/** The caller's own profile (role is needed by the UI to show admin links). */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return {
      _id: user._id,
      name: user.name,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

/** Admin: list users to manage Trusted Lender badges. */
export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(500);
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      email: u.email,
      role: u.role,
      trustedLender: u.trustedLender,
    }));
  },
});

/** Admin: mark or unmark a lender as Trusted Lender. */
export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const target = await ctx.db.get(userId);
    if (!target) throw new ConvexError("User not found.");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});

/**
 * Change a user's role. INTERNAL: not callable from any client.
 * Run from the CLI:  npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
 * or from the Convex dashboard's Functions page.
 */
export const setRole = internalMutation({
  args: { email: v.string(), role: roleValidator },
  handler: async (ctx, { email, role }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (!user) throw new ConvexError(`No user with email ${email}. They must sign in once first.`);
    await ctx.db.patch(user._id, { role });
    return { userId: user._id, role };
  },
});
