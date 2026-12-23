import { count as plural } from "@/lib/plural";
import styles from "./count.module.css";

const SHOWN = 8;

export function SearchResults<T extends { sku: string; name: string }>({ query, matches, detail, onPick }: { query: string; matches: T[]; detail: (p: T) => string; onPick: (p: T) => void }) {
  const q = query.trim();
  const status = q.length < 2 ? "" : !matches.length ? `No product matches “${q}”` : `${plural(matches.length, "match", "matches")}${matches.length > SHOWN ? `, showing ${SHOWN}` : ""}`;
  return (
    <>
      {/* always mounted, so screen readers hear the change */}
      <p className={status ? styles.hint : "sr-only"} role="status">{status}</p>
      {matches.length > 0 && (
        <ul className={styles.results} aria-label="Matching products">
          {matches.slice(0, SHOWN).map((p) => (
            <li key={p.sku}>
              <button className={styles.result} onClick={() => onPick(p)}>
                <span>{p.name}</span>
                <span className="mono">{detail(p)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
