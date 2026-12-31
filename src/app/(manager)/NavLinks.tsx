"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import styles from "./shell.module.css";

export interface NavItem {
  href: string;
  label: string;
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
  // Full prefetch only for the link being pointed at: all of them at once would strain the database.
  const [intent, setIntent] = useState("");
  return (
    <ul className={styles.nav}>
      {items.map((item) => (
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
      ))}
    </ul>
  );
}
