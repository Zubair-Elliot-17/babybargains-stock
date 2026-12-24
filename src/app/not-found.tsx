import Link from "next/link";

export default function NotFound() {
  return (
    <main className="panel" style={{ display: "grid", gap: "var(--space-3)", justifyItems: "start", margin: "var(--space-4)" }}>
      <h1>Page not found</h1>
      <p>This address doesn&apos;t match a screen, or the record is gone.</p>
      <Link className="btn btn-primary" href="/">Go to the start screen</Link>
    </main>
  );
}
