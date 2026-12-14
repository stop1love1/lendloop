"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { TrustedBadge } from "@/components/LoanCard";
import { RequestForm } from "@/components/RequestForm";
import { CATEGORIES, categoryLabel, conditionLabel, formatDate, type Category } from "@/lib/format";

export default function ToolsPage() {
  const [category, setCategory] = useState<Category | undefined>(undefined);
  const tools = useQuery(api.tools.list, { category });
  const [requesting, setRequesting] = useState<Id<"tools"> | null>(null);
  const [sentFor, setSentFor] = useState<Id<"tools"> | null>(null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">All tools</h1>
          <p className="text-sm text-stone-600">Request a tool for the dates you need it.</p>
        </div>
        <Link href="/my/listings" className="btn-secondary">+ List a tool</Link>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter by category">
        {[{ value: undefined, label: "All" }, ...CATEGORIES].map((c) => (
          <button
            key={c.label}
            role="tab"
            aria-selected={category === c.value}
            onClick={() => setCategory(c.value)}
            className={`badge cursor-pointer px-3 py-1 text-sm ${
              category === c.value ? "bg-emerald-700 text-white" : "bg-white text-stone-700 ring-1 ring-stone-200"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {tools === undefined ? (
        <p className="text-sm text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="text-sm text-stone-500">No tools in this category yet.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool._id} className="card flex flex-col">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-medium">{tool.name}</h2>
                  <p className="text-xs text-stone-500">
                    {categoryLabel(tool.category)} · {conditionLabel(tool.condition)} · lent by {tool.isMine ? "you" : tool.ownerFirstName}
                  </p>
                </div>
                {tool.availability.status === "available" ? (
                  <span className="badge bg-emerald-100 text-emerald-800">available</span>
                ) : (
                  <span className="badge bg-amber-100 text-amber-800">
                    on loan until {formatDate(tool.availability.until!)}
                  </span>
                )}
              </div>
              {tool.ownerTrusted && (
                <div className="mt-1">
                  <TrustedBadge />
                </div>
              )}
              {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
              {tool.availability.upcoming.length > 0 && (
                <p className="mt-2 text-xs text-stone-500">
                  Booked:{" "}
                  {tool.availability.upcoming
                    .slice(0, 3)
                    .map((b) => `${formatDate(b.startDate)}–${formatDate(b.endDate)}`)
                    .join(", ")}
                </p>
              )}
              <div className="mt-auto pt-3">
                {tool.isMine ? (
                  <p className="text-xs text-stone-500">This is your listing.</p>
                ) : requesting === tool._id ? (
                  <RequestForm
                    toolId={tool._id}
                    onSent={() => {
                      setRequesting(null);
                      setSentFor(tool._id);
                    }}
                    onCancel={() => setRequesting(null)}
                  />
                ) : sentFor === tool._id ? (
                  <p className="text-sm text-emerald-700">
                    Request sent. Track it in <Link className="underline" href="/my/requests">My requests</Link>.
                  </p>
                ) : (
                  <button className="btn-secondary" onClick={() => { setRequesting(tool._id); setSentFor(null); }}>
                    Request to borrow
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
