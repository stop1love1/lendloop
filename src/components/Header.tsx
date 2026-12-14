"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@convex/_generated/api";

const LINKS = [
  { href: "/tools", label: "All tools" },
  { href: "/my/listings", label: "My listings" },
  { href: "/my/requests", label: "My requests" },
  { href: "/my/incoming", label: "Incoming" },
];

function NavLink({ href, label }: { href: string; label: string }) {
  const active = usePathname().startsWith(href);
  return (
    <Link
      href={href}
      className={`rounded-md px-2 py-1 text-sm ${active ? "bg-stone-200 font-medium" : "text-stone-600 hover:text-stone-900"}`}
    >
      {label}
    </Link>
  );
}

function SignedInNav() {
  const me = useQuery(api.users.me);
  return (
    <nav className="flex flex-wrap items-center gap-1">
      {LINKS.map((l) => (
        <NavLink key={l.href} {...l} />
      ))}
      {me?.role === "admin" && <NavLink href="/admin" label="Admin" />}
      <span className="ml-2">
        <UserButton />
      </span>
    </nav>
  );
}

export function Header() {
  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <Link href="/" className="flex items-baseline gap-2">
          <span className="text-lg font-semibold tracking-tight text-emerald-800">LendLoop</span>
          <span className="hidden text-xs text-stone-500 sm:inline">neighborhood tool lending</span>
        </Link>
        <Show when="signed-in">
          <SignedInNav />
        </Show>
        <Show when="signed-out">
          <SignInButton mode="modal">
            <button className="btn-primary">Sign in</button>
          </SignInButton>
        </Show>
      </div>
    </header>
  );
}
