import { ConvexError } from "convex/values";

/**
 * Pure access-control and validation rules. No Convex context here, so every rule
 * is unit-tested directly; Convex functions call these and throw on denial.
 */

export type Role = "admin" | "user";
export type LoanStatus = "pending" | "approved" | "declined" | "returned" | "cancelled";

export interface Actor {
  _id: string;
  role: Role;
}

export interface ToolLike {
  ownerId: string;
}

export interface LoanLike {
  borrowerId: string;
  lenderId: string;
  status: LoanStatus;
  startDate: string;
  endDate: string;
}

export type LoanAction = "approve" | "decline" | "cancel" | "return";

export const isAdmin = (actor: Actor | null | undefined): boolean => actor?.role === "admin";

/** Owners edit their own listings. Admins may not edit others' text, only remove them. */
export function canEditTool(actor: Actor, tool: ToolLike): boolean {
  return actor._id === tool.ownerId;
}

export function canDeleteTool(actor: Actor, tool: ToolLike): boolean {
  return actor._id === tool.ownerId || isAdmin(actor);
}

export function canRequestTool(actor: Actor, tool: ToolLike): { ok: true } | { ok: false; reason: string } {
  if (actor._id === tool.ownerId) return { ok: false, reason: "You cannot borrow your own tool." };
  return { ok: true };
}

/** Can this user see the loan at all (parties to it, or an admin)? */
export function canViewLoan(actor: Actor, loan: LoanLike): boolean {
  return actor._id === loan.borrowerId || actor._id === loan.lenderId || isAdmin(actor);
}

/**
 * Who may perform which transition, and from which status.
 * Admins can view all loans, but act only as a party like anyone else.
 */
const TRANSITIONS: Record<LoanAction, { from: LoanStatus[]; to: LoanStatus; by: "lender" | "borrower" }> = {
  approve: { from: ["pending"], to: "approved", by: "lender" },
  decline: { from: ["pending"], to: "declined", by: "lender" },
  cancel: { from: ["pending", "approved"], to: "cancelled", by: "borrower" },
  return: { from: ["approved"], to: "returned", by: "lender" },
};

export function checkLoanAction(
  actor: Actor,
  loan: LoanLike,
  action: LoanAction,
): { ok: true; next: LoanStatus } | { ok: false; reason: string } {
  const rule = TRANSITIONS[action];
  const party = rule.by === "lender" ? loan.lenderId : loan.borrowerId;
  if (actor._id !== party) {
    return { ok: false, reason: `Only the ${rule.by} can ${action} this request.` };
  }
  if (!rule.from.includes(loan.status)) {
    return { ok: false, reason: `Cannot ${action} a loan that is ${loan.status}.` };
  }
  return { ok: true, next: rule.to };
}

// ---------- dates ----------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_LOAN_DAYS = 60;

export function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Validates a requested range. `today` is UTC; one day of grace lets users west of
 * UTC pick their local "today".
 */
export function validateDateRange(
  startDate: string,
  endDate: string,
  today: string = todayUtc(),
): { ok: true } | { ok: false; reason: string } {
  if (!isValidDate(startDate) || !isValidDate(endDate)) {
    return { ok: false, reason: "Dates must be valid and formatted YYYY-MM-DD." };
  }
  if (startDate > endDate) return { ok: false, reason: "The end date must be on or after the start date." };
  if (startDate < addDays(today, -1)) return { ok: false, reason: "The start date cannot be in the past." };
  if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) {
    return { ok: false, reason: `Loans can last at most ${MAX_LOAN_DAYS} days.` };
  }
  return { ok: true };
}

/** Inclusive date ranges overlap if each starts on or before the other ends. */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function findOverlap<T extends { startDate: string; endDate: string; status: LoanStatus }>(
  startDate: string,
  endDate: string,
  loans: T[],
): T | undefined {
  return loans.find((l) => l.status === "approved" && rangesOverlap(startDate, endDate, l.startDate, l.endDate));
}

// ---------- text input ----------

export function cleanText(value: string, field: string, min: number, max: number): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length < min) throw new ConvexError(`${field} must be at least ${min} characters.`);
  if (trimmed.length > max) throw new ConvexError(`${field} must be at most ${max} characters.`);
  return trimmed;
}

export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] || "Neighbor";
}
