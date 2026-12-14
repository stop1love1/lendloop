"use client";

import { useMutation } from "convex/react";
import { useState, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { describeActivity, errorMessage, formatDate, type Activity } from "@/lib/format";

export type LoanView = {
  _id: Id<"loans">;
  toolName: string;
  startDate: string;
  endDate: string;
  status: "pending" | "approved" | "declined" | "returned" | "cancelled";
  overdue: boolean;
  counterpartName: string;
  lenderTrusted: boolean;
  activity: Activity[];
};

const STATUS_STYLE: Record<LoanView["status"], string> = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  declined: "bg-stone-200 text-stone-700",
  returned: "bg-sky-100 text-sky-800",
  cancelled: "bg-stone-200 text-stone-700",
};

export function StatusBadge({ status, overdue }: { status: LoanView["status"]; overdue?: boolean }) {
  if (overdue) return <span className="badge bg-red-100 text-red-800">overdue</span>;
  return <span className={`badge ${STATUS_STYLE[status]}`}>{status}</span>;
}

export function TrustedBadge() {
  return <span className="badge bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">★ Trusted Lender</span>;
}

function ActivityList({ items }: { items: Activity[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-2 space-y-0.5 border-t border-stone-100 pt-2 text-xs text-stone-500">
      {items.map((a, i) => (
        <li key={i} className={a.status === "failed" ? "text-red-700" : undefined}>
          {describeActivity(a)}
        </li>
      ))}
    </ul>
  );
}

function ActionButton({
  label,
  run,
  variant = "secondary",
  onError,
}: {
  label: string;
  run: () => Promise<unknown>;
  variant?: "primary" | "secondary" | "danger";
  onError: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={`btn-${variant}`}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await run();
        } catch (e) {
          onError(errorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </button>
  );
}

/** One loan, from the borrower's or the lender's point of view. */
export function LoanCard({ loan, as, extra }: { loan: LoanView; as: "borrower" | "lender"; extra?: ReactNode }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const cancel = useMutation(api.loans.cancel);
  const markReturned = useMutation(api.loans.markReturned);
  const [error, setError] = useState<string | null>(null);
  const args = { loanId: loan._id };

  return (
    <li className="card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-medium">{loan.toolName}</span>
            <StatusBadge status={loan.status} overdue={loan.overdue} />
          </div>
          <p className="text-sm text-stone-600">
            {formatDate(loan.startDate)} → {formatDate(loan.endDate)} ·{" "}
            {as === "borrower" ? "from" : "requested by"} {loan.counterpartName}
            {as === "borrower" && loan.lenderTrusted && (
              <span className="ml-2">
                <TrustedBadge />
              </span>
            )}
          </p>
          {extra}
        </div>
        <div className="flex flex-wrap gap-2">
          {as === "lender" && loan.status === "pending" && (
            <>
              <ActionButton label="Approve" variant="primary" run={() => approve(args)} onError={setError} />
              <ActionButton label="Decline" run={() => decline(args)} onError={setError} />
            </>
          )}
          {as === "lender" && loan.status === "approved" && (
            <ActionButton label="Mark returned" variant="primary" run={() => markReturned(args)} onError={setError} />
          )}
          {as === "borrower" && (loan.status === "pending" || loan.status === "approved") && (
            <ActionButton label="Cancel" variant="danger" run={() => cancel(args)} onError={setError} />
          )}
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <ActivityList items={loan.activity} />
    </li>
  );
}
