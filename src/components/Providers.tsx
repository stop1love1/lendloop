"use client";

import { useAuth } from "@clerk/nextjs";
import { ConvexReactClient, useConvexAuth, useMutation } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@convex/_generated/api";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
const convex = convexUrl ? new ConvexReactClient(convexUrl) : null;

/** Upserts the user record the first time a signed-in session reaches Convex. */
function EnsureUser() {
  const { isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!isAuthenticated || done) return;
    store()
      .then(() => setDone(true))
      .catch((e) => console.error("Could not create user profile", e));
  }, [isAuthenticated, done, store]);

  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  if (!convex) {
    return (
      <p className="mx-auto max-w-xl p-8 text-sm">
        <strong>Setup needed:</strong> NEXT_PUBLIC_CONVEX_URL is not set. Run <code>npx convex dev</code> and see
        README.md → Local setup.
      </p>
    );
  }
  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      <EnsureUser />
      {children}
    </ConvexProviderWithClerk>
  );
}
