"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { count } from "@/lib/plural";
import { postCommand, reachable } from "@/lib/postCommand";
import styles from "./recall.module.css";

interface PullRow {
  branchId: string;
  sku: string;
  batchId: string;
  units: number;
}

interface Result {
  alreadyRecalled: boolean;
  recalledAt: string;
  pullList: PullRow[];
  units: number;
  branches: number;
}

// Typed-confirm quarantine (design D13). Native <dialog> traps focus and closes on Esc.
export function QuarantineDialog(props: {
  batchCode: string;
  units: number;
  branches: number;
  branchNames: Record<string, string>;
  onClose: (changed: boolean) => void;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const commandId = useRef(crypto.randomUUID()); // one id per dialog, so a resend can't double-post
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false); // outcome unknown: only an identical resend is allowed
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const matches = typed.trim().toUpperCase() === props.batchCode;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    setError(null);
    const r = await postCommand<Result>("/api/quarantine", { batchCode: props.batchCode, confirmCode: typed }, commandId);
    setBusy(false);
    setLocked("error" in r && !!r.unknown);
    if (!("error" in r)) return setResult(r.result);
    const retryAt = (r.details as { retryAt?: string } | undefined)?.retryAt;
    if (r.code === "COMMAND_ID_REUSED") setError("That request was already sent. Quarantine again to retry.");
    else if (r.code === "RATE_LIMITED" && retryAt) {
      const at = new Date(retryAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      // Still unknown: the limit may be answering a resend while the first request is saving.
      setError(r.unknown ? `Your first request may still be saving. Send again in a moment (limit resets ${at}).` : `Demo limit reached. Next quarantine available ${at}.`);
    }
    else setError(r.error);
  }

  const name = (id: string) => props.branchNames[id] ?? id;
  const tsv = () =>
    ["Branch\tSKU\tBatch\tUnits", ...(result?.pullList ?? []).map((r) => `${name(r.branchId)}\t${r.sku}\t${props.batchCode}\t${r.units}`)].join("\n");

  return (
    <dialog ref={ref} className={styles.dialog} onClose={() => {
      props.onClose(Boolean(result));
      if (locked && !result) void reachable().then((ok) => ok && router.refresh()); // it may have saved
    }} aria-labelledby="q-title">
      {!result ? (
        <form onSubmit={submit}>
          <h2 id="q-title">Pull {count(props.units, "unit")} from {count(props.branches, "branch", "branches")}?</h2>
          <p>
            Every unit of batch <span className="mono">{props.batchCode}</span> on a shelf is quarantined and can no longer be sold or transferred. This
            can&apos;t be undone.
          </p>
          <label htmlFor="confirm-code">Type {props.batchCode} to confirm</label>
          <input id="confirm-code" className="input mono" value={typed} readOnly={locked} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus />
          {error && <p className="banner banner-error" role="alert">{error}</p>}
          <div className={styles.dialogActions}>
            <button type="button" className="btn" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn btn-recall" disabled={!matches || busy}>{busy ? "Quarantining…" : locked ? "Send again" : "Quarantine batch"}</button>
          </div>
        </form>
      ) : (
        <div>
          <h2 id="q-title">{result.alreadyRecalled ? "Already quarantined" : `Quarantined ${count(result.units, "unit")} at ${count(result.branches, "branch", "branches")}`}</h2>
          {result.pullList.length > 0 ? (
            <>
              <p>Pull list for store teams:</p>
              <table>
                <thead>
                  <tr><th scope="col">Branch</th><th scope="col">SKU variant</th><th scope="col">Batch</th><th scope="col" className="num">Units to pull</th></tr>
                </thead>
                <tbody>
                  {result.pullList.map((r) => (
                    <tr key={`${r.branchId}-${r.sku}`}>
                      <th scope="row">{name(r.branchId)}</th>
                      <td className="mono">{r.sku}</td>
                      <td className="mono">{props.batchCode}</td>
                      <td className="num">{r.units}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p>No units were on a shelf; the batch is now blocked from any future sale or delivery.</p>
          )}
          <div className={styles.dialogActions}>
            <button className="btn" onClick={() => window.print()}>Print</button>
            <button className="btn" onClick={() => navigator.clipboard.writeText(tsv())}>Copy</button>
            <button className="btn btn-primary" onClick={() => ref.current?.close()} autoFocus>Done</button>
          </div>
        </div>
      )}
    </dialog>
  );
}
