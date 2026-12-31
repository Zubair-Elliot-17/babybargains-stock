export type CommandOutcome<T> =
  | { result: T }
  | { error: string; code?: string; details?: unknown; unknown?: boolean };

// Check before refreshing: a refresh that can't reach the server becomes a full reload onto an error page.
export async function reachable(): Promise<boolean> {
  try {
    return (await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(5_000) })).ok;
  } catch {
    return false;
  }
}

// Client side of a command route. The commandId is kept only while the outcome is unknown (no readable
// answer, or a 5xx): the caller must then lock its form so a retry resends the identical request, which the server
// replays instead of running twice. A definite answer (success or 4xx, which rolls back) gets a new id.
export async function postCommand<T>(url: string, body: object, id: { current: string; unsure?: boolean }): Promise<CommandOutcome<T>> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ commandId: id.current, ...body }), signal: AbortSignal.timeout(30_000) });
  } catch {
    id.unsure = true;
    return { error: "No answer from the server. It may have been saved: send again to check.", unknown: true };
  }
  const data = await res.json().catch(() => null);
  if (res.status >= 500 || (res.ok && !data)) {
    id.unsure = true;
    return { error: "The server had a problem. It may have been saved: send again to check.", unknown: true };
  }
  // A limit on a resend says nothing about the first send, which may still be saving: stay unknown.
  const unknown = res.status === 429 && id.unsure;
  if (res.status !== 429) id.unsure = false;
  if (res.status !== 429) id.current = crypto.randomUUID(); // limited: nothing ran under it, or the first send is still saving
  if (res.ok) return { result: data?.result as T };
  return { error: data?.error?.message ?? "Couldn't save. Retry", code: data?.error?.code, details: data?.error?.details, ...(unknown && { unknown }) };
}
