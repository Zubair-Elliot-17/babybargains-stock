import { connection } from "next/server";
import { cols } from "@/domain/collections";
import { getDb } from "@/lib/db";
import { Wordmark } from "@/components/Wordmark";
import type { Metadata } from "next";
import { LoginChoice } from "./LoginChoice";
import styles from "./login.module.css";

export const metadata: Metadata = { title: "Choose a role · BabyBargains Stock" };

async function branches(): Promise<{ id: string; name: string }[] | null> {
  try {
    const rows = await cols(await getDb()).branches.find({}, { projection: { name: 1 } }).sort({ name: 1 }).toArray();
    return rows.map((b) => ({ id: b._id, name: b.name }));
  } catch (err) {
    console.error(JSON.stringify({ level: "error", at: new Date().toISOString(), command: "loginBranches", errorClass: err instanceof Error ? err.name : "unknown" }));
    return null;
  }
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export default async function LoginPage() {
  await connection(); // render per request: the branch list must come from the live database, not the build
  const list = await branches();
  const points = (
    <ul className={styles.points}>
      <li><Icon d="M12 3 2.5 20h19zM12 10v4M12 17v.01" />Trace a recalled batch to each shelf and pull it everywhere at once.</li>
      <li><Icon d="M7 3h10v18H7zM11 18h2" />Count stock on a phone, even where the signal drops.</li>
      <li><Icon d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4" />Move stock between 15 branches before anyone runs out.</li>
    </ul>
  );
  return (
    <main className={styles.page}>
      <section className={styles.hero} aria-label="About this demo">
        <div className={styles.label}>
          <h1 className={styles.claim}>Every unit, every branch, one ledger.</h1>
          <div className={styles.pointsWide}>{points}</div>
          <details className={styles.pointsNarrow}>
            <summary>How it works</summary>
            {points}
          </details>
        </div>
        {list && list.length > 0 && (
          <div className={styles.batch}>
            <p className={styles.batchHead}>
              <span>Try a recall on batch <span className="mono">B-4471</span></span>
              <span className={styles.batchNote}>{list.length} branches to check</span>
            </p>
            <ul className={styles.branches}>
              {list.map((b) => <li key={b.id}>{b.name}</li>)}
            </ul>
          </div>
        )}
        <p className={styles.footnote}>
          Fictional chain, synthetic data, resets nightly.{" "}
          <a href="https://github.com/Zubair-Elliot-17/babybargains-stock">Source on GitHub</a>
        </p>
      </section>
      <div className={styles.panel}>
        <Wordmark />
        <p className={styles.lede}>Stock control for a fictional UK chain of baby-goods shops.</p>
        <p className={styles.session}>Demo: no password. Pick a role to look around.</p>
        <h2>Choose a demo role</h2>
        {list === null && (
          <p className="banner banner-error" role="alert">Couldn&apos;t load branches. Clerk sign-in is unavailable; reload to retry.</p>
        )}
        <LoginChoice branches={list ?? []} />
      </div>
    </main>
  );
}
