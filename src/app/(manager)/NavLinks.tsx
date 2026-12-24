"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import styles from "./shell.module.css";

const RELEASED = 4; // highest milestone shipped; later items show as "coming"

export interface NavItem {
  href: string;
  label: string;
  milestone: number;
}

export function NavLinks({ items, awaiting = 0 }: { items: NavItem[]; awaiting?: number }) {
  const path = usePathname();
  const nav = useRef<HTMLUListElement>(null);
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
            <Link href={item.href} className={styles.link} aria-current={path === item.href || path.startsWith(`${item.href}/`) ? "page" : undefined}>
              {item.label}
              {item.href === "/stocktakes" && awaiting > 0 && <span className={styles.badge} aria-label={`${awaiting} awaiting review`}>{awaiting}</span>}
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
