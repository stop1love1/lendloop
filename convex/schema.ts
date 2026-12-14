import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const roleValidator = v.union(v.literal("admin"), v.literal("user"));

export const categoryValidator = v.union(
  v.literal("power_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("other"),
);

export const conditionValidator = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

export const loanStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned"),
  v.literal("cancelled"),
);

export const eventKindValidator = v.union(
  v.literal("notification"),
  v.literal("reminder"),
  v.literal("error"),
);

export const eventStatusValidator = v.union(
  v.literal("pending"), // created, first delivery not yet attempted
  v.literal("retrying"), // a delivery attempt failed, another one is scheduled
  v.literal("delivered"), // n8n accepted the notification webhook
  v.literal("sent"), // n8n reported the reminder as sent
  v.literal("failed"), // gave up (or n8n reported a failure)
);

export default defineSchema({
  users: defineTable({
    clerkId: v.string(),
    name: v.string(),
    email: v.string(),
    role: roleValidator,
    trustedLender: v.boolean(),
  })
    .index("by_clerkId", ["clerkId"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    // Snapshot of the tool name, so loan history stays readable if a listing is removed.
    toolName: v.string(),
    borrowerId: v.id("users"),
    lenderId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD
    endDate: v.string(), // YYYY-MM-DD
    status: loanStatusValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender", ["lenderId"])
    .index("by_status_endDate", ["status", "endDate"]),

  automationEvents: defineTable({
    // Optional only for n8n workflow errors that are not tied to a loan.
    loanId: v.optional(v.id("loans")),
    kind: eventKindValidator,
    status: eventStatusValidator,
    // Unique: enforced in mutations (lookup by index inside the same transaction).
    idempotencyKey: v.string(),
    // For notifications: e.g. "loan.requested", and who receives it.
    eventType: v.optional(v.string()),
    recipientRole: v.optional(v.union(v.literal("lender"), v.literal("borrower"))),
    detail: v.string(),
    attempts: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_idempotencyKey", ["idempotencyKey"])
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),

  // One row per outbound webhook attempt (Convex -> n8n).
  deliveryAttempts: defineTable({
    eventId: v.id("automationEvents"),
    attempt: v.number(),
    ok: v.boolean(),
    httpStatus: v.optional(v.number()),
    error: v.optional(v.string()),
    at: v.number(),
  }).index("by_event", ["eventId"]),
});
