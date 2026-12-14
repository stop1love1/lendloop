import { describe, expect, it } from "vitest";
import {
  addDays,
  canDeleteTool,
  canEditTool,
  canRequestTool,
  canViewLoan,
  checkLoanAction,
  cleanText,
  findOverlap,
  firstName,
  isAdmin,
  isValidDate,
  rangesOverlap,
  validateDateRange,
  type Actor,
  type LoanLike,
} from "../convex/lib/access";

const alice: Actor = { _id: "alice", role: "user" }; // lender
const bob: Actor = { _id: "bob", role: "user" }; // borrower
const carol: Actor = { _id: "carol", role: "user" }; // stranger
const admin: Actor = { _id: "admin", role: "admin" };

const tool = { ownerId: "alice" };
const loan = (status: LoanLike["status"]): LoanLike => ({
  borrowerId: "bob",
  lenderId: "alice",
  status,
  startDate: "2026-12-20",
  endDate: "2026-12-22",
});

describe("tool permissions", () => {
  it("only the owner can edit a listing (admins cannot edit others' text)", () => {
    expect(canEditTool(alice, tool)).toBe(true);
    expect(canEditTool(bob, tool)).toBe(false);
    expect(canEditTool(admin, tool)).toBe(false);
  });

  it("the owner or an admin can delete a listing", () => {
    expect(canDeleteTool(alice, tool)).toBe(true);
    expect(canDeleteTool(admin, tool)).toBe(true);
    expect(canDeleteTool(bob, tool)).toBe(false);
  });

  it("nobody can borrow their own tool", () => {
    expect(canRequestTool(alice, tool)).toEqual({ ok: false, reason: expect.stringMatching(/own tool/) });
    expect(canRequestTool(bob, tool)).toEqual({ ok: true });
  });

  it("isAdmin handles missing users", () => {
    expect(isAdmin(admin)).toBe(true);
    expect(isAdmin(alice)).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });
});

describe("loan permissions", () => {
  it("parties and admins can view a loan; strangers cannot", () => {
    expect(canViewLoan(alice, loan("pending"))).toBe(true);
    expect(canViewLoan(bob, loan("pending"))).toBe(true);
    expect(canViewLoan(admin, loan("pending"))).toBe(true);
    expect(canViewLoan(carol, loan("pending"))).toBe(false);
  });

  it("only the lender approves or declines a pending request", () => {
    expect(checkLoanAction(alice, loan("pending"), "approve")).toEqual({ ok: true, next: "approved" });
    expect(checkLoanAction(alice, loan("pending"), "decline")).toEqual({ ok: true, next: "declined" });
    expect(checkLoanAction(bob, loan("pending"), "approve").ok).toBe(false);
    expect(checkLoanAction(carol, loan("pending"), "decline").ok).toBe(false);
  });

  it("admins act only on loans they are party to", () => {
    expect(checkLoanAction(admin, loan("pending"), "approve").ok).toBe(false);
    expect(checkLoanAction(admin, loan("approved"), "return").ok).toBe(false);
  });

  it("only the lender marks an approved loan as returned", () => {
    expect(checkLoanAction(alice, loan("approved"), "return")).toEqual({ ok: true, next: "returned" });
    expect(checkLoanAction(bob, loan("approved"), "return").ok).toBe(false);
    expect(checkLoanAction(alice, loan("pending"), "return").ok).toBe(false);
  });

  it("only the borrower cancels, and only while pending or approved", () => {
    expect(checkLoanAction(bob, loan("pending"), "cancel")).toEqual({ ok: true, next: "cancelled" });
    expect(checkLoanAction(bob, loan("approved"), "cancel")).toEqual({ ok: true, next: "cancelled" });
    expect(checkLoanAction(bob, loan("returned"), "cancel").ok).toBe(false);
    expect(checkLoanAction(alice, loan("pending"), "cancel").ok).toBe(false);
  });

  it("terminal states cannot transition", () => {
    for (const status of ["declined", "returned", "cancelled"] as const) {
      expect(checkLoanAction(alice, loan(status), "approve").ok).toBe(false);
      expect(checkLoanAction(alice, loan(status), "decline").ok).toBe(false);
    }
  });
});

describe("date validation", () => {
  const today = "2026-12-14";

  it("validates YYYY-MM-DD calendar dates", () => {
    expect(isValidDate("2026-12-14")).toBe(true);
    expect(isValidDate("2026-02-30")).toBe(false);
    expect(isValidDate("2026-2-3")).toBe(false);
    expect(isValidDate("not-a-date")).toBe(false);
  });

  it("accepts a valid future range, including a single day", () => {
    expect(validateDateRange("2026-12-20", "2026-12-22", today)).toEqual({ ok: true });
    expect(validateDateRange(today, today, today)).toEqual({ ok: true });
  });

  it("rejects end before start, past starts, bad formats and very long loans", () => {
    expect(validateDateRange("2026-12-22", "2026-12-20", today).ok).toBe(false);
    expect(validateDateRange("2026-12-01", "2026-12-20", today).ok).toBe(false);
    expect(validateDateRange("12/20/2026", "2026-12-22", today).ok).toBe(false);
    expect(validateDateRange("2026-12-15", addDays("2026-12-15", 60), today).ok).toBe(false);
    expect(validateDateRange("2026-12-15", addDays("2026-12-15", 59), today).ok).toBe(true);
  });

  it("allows yesterday (UTC) for users west of UTC", () => {
    expect(validateDateRange("2026-12-13", "2026-12-14", today).ok).toBe(true);
    expect(validateDateRange("2026-12-12", "2026-12-14", today).ok).toBe(false);
  });
});

describe("overlap detection", () => {
  it("treats ranges as inclusive", () => {
    expect(rangesOverlap("2026-12-20", "2026-12-22", "2026-12-22", "2026-12-25")).toBe(true);
    expect(rangesOverlap("2026-12-20", "2026-12-22", "2026-12-23", "2026-12-25")).toBe(false);
    expect(rangesOverlap("2026-12-18", "2026-12-30", "2026-12-20", "2026-12-22")).toBe(true);
  });

  it("only approved loans block a new request", () => {
    const loans = [
      { ...loan("pending"), startDate: "2026-12-20", endDate: "2026-12-22" },
      { ...loan("returned"), startDate: "2026-12-20", endDate: "2026-12-22" },
      { ...loan("approved"), startDate: "2026-12-26", endDate: "2026-12-28" },
    ];
    expect(findOverlap("2026-12-21", "2026-12-23", loans)).toBeUndefined();
    expect(findOverlap("2026-12-27", "2026-12-29", loans)?.startDate).toBe("2026-12-26");
  });
});

describe("text helpers", () => {
  it("trims, collapses whitespace and enforces length", () => {
    expect(cleanText("  Cordless   drill ", "Name", 2, 80)).toBe("Cordless drill");
    expect(() => cleanText("x", "Name", 2, 80)).toThrow();
    expect(() => cleanText("x".repeat(81), "Name", 2, 80)).toThrow();
  });

  it("extracts a first name for minimal notification payloads", () => {
    expect(firstName("Alice Archer")).toBe("Alice");
    expect(firstName("   ")).toBe("Neighbor");
  });
});
