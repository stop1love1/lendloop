"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { ToolForm } from "@/components/ToolForm";
import { categoryLabel, conditionLabel, errorMessage, formatDate } from "@/lib/format";

export default function MyListingsPage() {
  const tools = useQuery(api.tools.mine);
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-8">
      <section className="card space-y-3">
        <h1 className="text-xl font-semibold">List a tool</h1>
        <ToolForm submitLabel="Add listing" onSubmit={(input) => create(input)} />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">My listings</h2>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {tools === undefined ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : tools.length === 0 ? (
          <p className="text-sm text-stone-500">You haven&apos;t listed anything yet.</p>
        ) : (
          <ul className="space-y-3">
            {tools.map((tool) => (
              <li key={tool._id} className="card">
                {editing === tool._id ? (
                  <ToolForm
                    initial={{
                      name: tool.name,
                      category: tool.category,
                      condition: tool.condition,
                      description: tool.description,
                    }}
                    submitLabel="Save changes"
                    onSubmit={async (input) => {
                      await update({ toolId: tool._id, ...input });
                      setEditing(null);
                    }}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{tool.name}</p>
                      <p className="text-xs text-stone-500">
                        {categoryLabel(tool.category)} · {conditionLabel(tool.condition)} ·{" "}
                        {tool.availability.status === "available"
                          ? "available"
                          : `on loan until ${formatDate(tool.availability.until!)}`}
                        {tool.pendingRequests > 0 && ` · ${tool.pendingRequests} pending request(s)`}
                      </p>
                      {tool.description && <p className="mt-1 text-sm text-stone-700">{tool.description}</p>}
                    </div>
                    <div className="flex gap-2">
                      <button className="btn-secondary" onClick={() => setEditing(tool._id)}>Edit</button>
                      <button
                        className="btn-danger"
                        onClick={async () => {
                          if (!window.confirm(`Delete "${tool.name}"? Open requests will be cancelled.`)) return;
                          setError(null);
                          try {
                            await remove({ toolId: tool._id });
                          } catch (e) {
                            setError(errorMessage(e));
                          }
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
