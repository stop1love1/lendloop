"use client";

import { Show, SignInButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { categoryLabel } from "@/lib/format";

function PublicToolList() {
  // Public query: returns only { name, category } for tools available today.
  const tools = useQuery(api.tools.publicList);

  if (tools === undefined) return <p className="text-sm text-stone-500">Loading tools…</p>;
  if (tools.length === 0) {
    return <p className="text-sm text-stone-500">No tools listed yet. Be the first to lend one!</p>;
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool, i) => (
        <li key={`${tool.name}-${i}`} className="card flex items-center justify-between py-3">
          <span className="font-medium">{tool.name}</span>
          <span className="badge bg-stone-100 text-stone-600">{categoryLabel(tool.category)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function HomePage() {
  return (
    <div className="space-y-10">
      <section className="space-y-4 py-6 text-center">
        <h1 className="text-4xl font-semibold tracking-tight">LendLoop</h1>
        <p className="text-lg text-stone-600">Borrow what you need. Lend what you don&apos;t.</p>
        <div>
          <Show when="signed-out">
            <SignInButton mode="modal">
              <button className="btn-primary px-5 py-2 text-base">Sign in to lend or borrow</button>
            </SignInButton>
          </Show>
          <Show when="signed-in">
            <Link href="/tools" className="btn-primary px-5 py-2 text-base">
              Browse the board
            </Link>
          </Show>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Available right now</h2>
        <PublicToolList />
      </section>
    </div>
  );
}
