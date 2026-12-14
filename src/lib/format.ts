import { ConvexError } from "convex/values";

export const CATEGORIES = [
  { value: "power_tools", label: "Power tools" },
  { value: "garden", label: "Garden" },
  { value: "kitchen", label: "Kitchen" },
  { value: "camping", label: "Camping" },
  { value: "other", label: "Other" },
] as const;

export type Category = (typeof CATEGORIES)[number]["value"];

export const CONDITIONS = [
  { value: "new", label: "Like new" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
  { value: "worn", label: "Well used" },
] as const;

export type Condition = (typeof CONDITIONS)[number]["value"];

export const categoryLabel = (c: string) => CATEGORIES.find((x) => x.value === c)?.label ?? c;
export const conditionLabel = (c: string) => CONDITIONS.find((x) => x.value === c)?.label ?? c;

export function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export type Activity = {
  kind: "notification" | "reminder" | "error";
  status: "pending" | "retrying" | "delivered" | "sent" | "failed";
  eventType: string | null;
  updatedAt: number;
};

/** "Reminder sent 2 days ago", "Approval notice delivered 1 hour ago", ... */
export function describeActivity(a: Activity): string {
  const what =
    a.kind === "reminder"
      ? "Reminder"
      : a.kind === "error"
        ? "Automation error"
        : `${(a.eventType ?? "loan.updated").replace("loan.", "").replace(/^\w/, (c) => c.toUpperCase())} notice`;
  const verb: Record<Activity["status"], string> = {
    pending: "queued",
    retrying: "retrying",
    delivered: "delivered",
    sent: "sent",
    failed: "failed",
  };
  return `${what} ${verb[a.status]} ${timeAgo(a.updatedAt)}`;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ConvexError) return typeof e.data === "string" ? e.data : "Request was rejected.";
  return "Something went wrong. Please try again.";
}

export function todayLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}
