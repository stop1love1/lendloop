"use client";

import { LoanCard, type LoanView } from "./LoanCard";

export function LoanList({
  loans,
  as,
  empty,
}: {
  loans: LoanView[] | undefined;
  as: "borrower" | "lender";
  empty: string;
}) {
  if (loans === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  if (loans.length === 0) return <p className="text-sm text-stone-500">{empty}</p>;

  const open = loans.filter((l) => l.status === "pending" || l.status === "approved");
  const closed = loans.filter((l) => !(l.status === "pending" || l.status === "approved"));
  return (
    <div className="space-y-6">
      {open.length > 0 && (
        <ul className="space-y-3">
          {open.map((l) => (
            <LoanCard key={l._id} loan={l} as={as} />
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <details className="space-y-3" open={open.length === 0}>
          <summary className="cursor-pointer text-sm text-stone-500">History ({closed.length})</summary>
          <ul className="mt-3 space-y-3">
            {closed.map((l) => (
              <LoanCard key={l._id} loan={l} as={as} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
