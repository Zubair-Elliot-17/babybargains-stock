import { createHash, randomUUID } from "node:crypto";
import type { ClientSession } from "mongodb";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { consume, consumeIp, type ActionClass, refund } from "@/auth/rateLimit";
import { COOKIE, hashIp, requireRole, verifySession, type Role, type Session } from "@/auth/session";
import { cols, type Cols } from "@/domain/collections";
import { DomainError, RateLimited } from "@/domain/errors";
import { assertSameCommand, runCommand, type CommandCtx } from "@/domain/ledger/write";
import { logCommand } from "@/ops/log";
import { getClient, getDb } from "./db";

// Shared route-handler pipeline:
// session → role → Zod → replay of a finished commandId → precheck → rate limit → transaction → log.

export const CommandId = z.string().uuid();

// shortcut: trusts the proxy headers Vercel sets (and overwrites); behind another host, read the IP its proxy guarantees.
export function clientIp(req: Request): string | null {
  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim();
  if (!ip?.includes(":")) return ip || null;
  if (ip.includes(".")) return ip.slice(ip.lastIndexOf(":") + 1); // IPv4-mapped (::ffff:1.2.3.4)
  // IPv6: one subscriber usually holds a whole /64, so key on that prefix.
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array(8 - h.length - (tail ? tail.split(":").length : 0)).fill("0")] : h;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

const sortKeys = (_k: string, v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v;

export async function currentSession(): Promise<Session | null> {
  return verifySession((await cookies()).get(COOKIE)?.value);
}

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof DomainError) {
    return NextResponse.json({ error: { code: err.code, message: err.message, details: err.details } }, { status: err.status });
  }
  if (err instanceof z.ZodError) {
    return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Invalid input", details: err.issues } }, { status: 400 });
  }
  return NextResponse.json({ error: { code: "INTERNAL", message: "Couldn't save. Retry" } }, { status: 500 });
}

export async function handleCommand<I extends { commandId: string }, T>(
  req: Request,
  opts: {
    name: string;
    target?: string; // route param (e.g. stocktake id), part of the fingerprint
    role: Role;
    actionClass: ActionClass;
    input: z.ZodType<I>;
    precheck?: (input: I) => void; // cheap validation that must not spend rate-limit budget
    run: (c: Cols, s: ClientSession, ctx: CommandCtx, input: I, session: Session) => Promise<T>;
    present?: (result: T) => unknown; // shapes the response, also for replays; the stored result stays as run returned it
  },
): Promise<NextResponse> {
  const started = Date.now();
  const requestId = randomUUID();
  let session: Session | null = null;
  let commandId: string | undefined;
  const spent: string[] = []; // rate-limit buckets this command used up
  try {
    session = requireRole(await currentSession(), opts.role);
    const raw: unknown = await req.json();
    const input = opts.input.parse(raw);
    commandId = input.commandId;
    // Raw body with sorted keys, not the parsed input, so a schema change or key reorder across a deploy can't turn a retry into a 409.
    const fingerprint = createHash("sha256").update(JSON.stringify([opts.name, session.sid, raw, ...(opts.target ? [opts.target] : [])], sortKeys)).digest("hex");
    const [client, db] = await Promise.all([getClient(), getDb()]);
    const prior = await cols(db).commandLog.findOne({ _id: commandId, result: { $ne: null } });
    if (prior) {
      assertSameCommand(prior, fingerprint);
      logCommand({ requestId, role: session.role, branchId: session.branchId, command: opts.name, commandId, outcome: "replayed", ms: Date.now() - started });
      return NextResponse.json({ result: opts.present ? opts.present(prior.result as T) : prior.result, replayed: true });
    }
    opts.precheck?.(input);
    const ip = clientIp(req);
    // First, so a refusal here doesn't spend the session's budget.
    const ipBucket = ip ? await consumeIp(db, hashIp(ip), opts.actionClass) : null;
    if (ipBucket) spent.push(ipBucket);
    spent.push(await consume(db, session.sid, opts.actionClass));
    const ctx: CommandCtx = { commandId, actor: `${session.role}:${session.sid.slice(0, 8)}`, origin: "visitor", fingerprint };
    const { result, replayed } = await runCommand(client, db, opts.name, ctx, (c, s) => opts.run(c, s, ctx, input, session!));
    logCommand({ requestId, role: session.role, branchId: session.branchId, command: opts.name, commandId, outcome: replayed ? "replayed" : "ok", ms: Date.now() - started });
    return NextResponse.json({ result: opts.present ? opts.present(result) : result, replayed });
  } catch (err) {
    const known = err instanceof DomainError || err instanceof z.ZodError;
    logCommand({
      requestId, role: session?.role, branchId: session?.branchId, command: opts.name, commandId,
      outcome: known ? "rejected" : "error", ms: Date.now() - started,
      errorClass: err instanceof Error ? err.name : typeof err,
      errorCode: err instanceof DomainError ? err.code : undefined,
    });
    if (!known) console.error(err);
    // Also when the session is over its limit: its refused calls mustn't use up the whole address's budget.
    if (!known || err instanceof RateLimited) await getDb().then((db) => refund(db, spent)).catch(() => {}); // best effort: the database may be what failed
    return errorResponse(err);
  }
}
