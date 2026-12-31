"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import styles from "./shell.module.css";

const RELEASED = 4; // highest milestone shipped; later items show as "coming"

export interface NavItem {
  href: string;
  label: string;
  milestone: number;
}

// These show stock as sellable or movable, so they are never served from the client cache.
export const ALWAYS_FRESH = ["/recall", "/stock", "/transfers"];

// A pulsing dot while this link is still loading, so a click reacts at once. (Route icons live in the CSS.)
function Pending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return <span className={styles.pending} aria-hidden />;
}

export function NavLinks({ items, awaiting = 0 }: { items: NavItem[]; awaiting?: number }) {
  const path = usePathname();
  const nav = useRef<HTMLUListElement>(null);
  // Full prefetch only for the link being pointed at: all of them at once would strain the database.
  const [intent, setIntent] = useState("");
  // On narrow screens the strip scrolls sideways: centre the current item (scrollIntoView could move the page too).
  useEffect(() => {
    const ul = nav.current;
    const current = ul?.querySelector('[aria-current="page"]');
    if (!ul || !current) return;
    const item = current.getBoundingClientRect();
    const strip = ul.getBoundingClientRect();
    ul.scrollLeft += item.left - strip.left - (strip.width - item.width) / 2;
  }, [path]);
  return (
    <ul ref={nav} className={styles.nav}>
      {items.map((item) =>
        item.milestone <= RELEASED ? (
          <li key={item.href}>
            <Link
              href={item.href}
              className={styles.link}
              aria-current={path === item.href || path.startsWith(`${item.href}/`) ? "page" : undefined}
              prefetch={intent === item.href && !ALWAYS_FRESH.includes(item.href) ? true : null}
              onMouseEnter={() => setIntent(item.href)}
              onFocus={() => setIntent(item.href)}
              onTouchStart={() => setIntent(item.href)}
            >
              {item.label}
              {item.href === "/stocktakes" && awaiting > 0 && <span className={styles.badge} aria-label={`${awaiting} awaiting review`}>{awaiting}</span>}
              <Pending />
            </Link>
          </li>
        ) : (
          <li key={item.href}>
            <span className={`${styles.link} ${styles.soon}`} title={`${item.label} arrives in Milestone ${item.milestone}`}>
              {item.label} <small>M{item.milestone}</small>
            </span>
          </li>
        ),
      )}
    </ul>
  );
}
