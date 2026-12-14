"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import { StatusBadge, TrustedBadge } from "@/components/LoanCard";
import { categoryLabel, describeActivity, errorMessage, formatDate, timeAgo } from "@/lib/format";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function AdminDashboard() {
  const failures = useQuery(api.automation.recentFailures);
  const users = useQuery(api.users.listForAdmin);
  const tools = useQuery(api.tools.list, {});
  const loans = useQuery(api.loans.all);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const removeTool = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="space-y-10">
      <h1 className="text-2xl font-semibold">Admin</h1>
      {error && <p className="text-sm text-red-700">{error}</p>}

      <Section title="Recent automation failures">
        {failures === undefined ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : failures.length === 0 ? (
          <p className="text-sm text-stone-500">No failures. All automations are healthy.</p>
        ) : (
          <ul className="card divide-y divide-stone-100 p-0">
            {failures.map((f) => (
              <li key={f._id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2 text-sm">
                <span>
                  <span className={`badge mr-2 ${f.status === "failed" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>
                    {f.kind} · {f.status}
                  </span>
                  {f.detail}
                </span>
                <span className="text-xs text-stone-500">
                  {f.attempts} attempt(s) · {timeAgo(f.updatedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Members">
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-left text-xs text-stone-500">
              <tr>
                <th className="px-4 py-2">Name</th>
                <th className="px-4 py-2">Email</th>
                <th className="px-4 py-2">Role</th>
                <th className="px-4 py-2">Trusted Lender</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {users?.map((u) => (
                <tr key={u._id}>
                  <td className="px-4 py-2">{u.name}</td>
                  <td className="px-4 py-2 text-stone-600">{u.email}</td>
                  <td className="px-4 py-2">{u.role}</td>
                  <td className="px-4 py-2">
                    <label className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={u.trustedLender}
                        onChange={(e) => run(() => setTrusted({ userId: u._id, trusted: e.target.checked }))}
                      />
                      {u.trustedLender && <TrustedBadge />}
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-stone-500">
          Roles can only be changed from the Convex CLI or dashboard: <code>npx convex run users:setRole</code>.
        </p>
      </Section>

      <Section title="All listings">
        <ul className="card divide-y divide-stone-100 p-0">
          {tools?.map((t) => (
            <li key={t._id} className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
              <span>
                {t.name} <span className="text-stone-500">· {categoryLabel(t.category)} · by {t.ownerFirstName}</span>
              </span>
              <button
                className="btn-danger"
                onClick={() => {
                  if (window.confirm(`Remove "${t.name}"? Open loans will be cancelled.`)) {
                    void run(() => removeTool({ toolId: t._id }));
                  }
                }}
              >
                Remove
              </button>
            </li>
          ))}
          {tools?.length === 0 && <li className="px-4 py-2 text-sm text-stone-500">No listings.</li>}
        </ul>
      </Section>

      <Section title="All loans">
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-left text-xs text-stone-500">
              <tr>
                <th className="px-4 py-2">Tool</th>
                <th className="px-4 py-2">Lender → Borrower</th>
                <th className="px-4 py-2">Dates</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Latest automation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {loans?.map((l) => (
                <tr key={l._id}>
                  <td className="px-4 py-2">{l.toolName}</td>
                  <td className="px-4 py-2">
                    {l.lenderName} → {l.borrowerName}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {formatDate(l.startDate)} – {formatDate(l.endDate)}
                  </td>
                  <td className="px-4 py-2">
                    <StatusBadge status={l.status} overdue={l.overdue} />
                  </td>
                  <td className="px-4 py-2 text-xs text-stone-500">
                    {l.activity[0] ? describeActivity(l.activity[0]) : "–"}
                  </td>
                </tr>
              ))}
              {loans?.length === 0 && (
                <tr>
                  <td className="px-4 py-2 text-stone-500" colSpan={5}>No loans yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

export default function AdminPage() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  if (me?.role !== "admin") {
    return (
      <div className="card">
        <h1 className="font-semibold">Admins only</h1>
        <p className="text-sm text-stone-600">Your account does not have the admin role.</p>
      </div>
    );
  }
  return <AdminDashboard />;
}
