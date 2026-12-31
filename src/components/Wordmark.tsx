// Wordmark: a cobalt box mark and the name; text takes the surrounding colour so it reads on navy and white.
export function Wordmark() {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10, whiteSpace: "nowrap", lineHeight: 1 }}>
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true" style={{ flex: "none" }}>
        <rect width="30" height="30" rx="9" fill="var(--color-accent)" />
        <path d="M15 6.5 22.5 10.5v9L15 23.5l-7.5-4v-9z M7.5 10.5 15 14.5l7.5-4 M15 14.5v9" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinejoin="round" />
        <circle cx="22.5" cy="8" r="3.5" fill="var(--color-coral)" />
      </svg>
      <span style={{ fontWeight: 800, fontSize: 18, letterSpacing: "-0.02em" }}>BabyBargains</span>{" "}
      <span style={{ fontWeight: 500, fontSize: 15, opacity: 0.8 }}>Stock</span>
    </span>
  );
}
