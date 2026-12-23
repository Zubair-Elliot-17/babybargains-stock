"use client";

import { useEffect } from "react";

// Shared body of every error.tsx. Server errors reach the client as a digest only, so none of the message is shown.
export function ErrorScreen({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <div className="panel" role="alert" style={{ display: "grid", gap: "var(--space-3)", justifyItems: "start", margin: "var(--space-4)" }}>
      <h1>Something went wrong</h1>
      <p>This screen couldn&apos;t load. Try again in a moment.</p>
      {error.digest && <p className="mono">Reference {error.digest}</p>}
      <button className="btn btn-primary" onClick={() => retry()}>Try again</button>
    </div>
  );
}
