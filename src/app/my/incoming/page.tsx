"use client";

import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { LoanList } from "@/components/LoanList";

export default function IncomingPage() {
  const loans = useQuery(api.loans.incoming);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Incoming requests</h1>
        <p className="text-sm text-stone-600">Neighbors who want to borrow your tools.</p>
      </div>
      <LoanList loans={loans} as="lender" empty="No requests on your tools yet." />
    </div>
  );
}
