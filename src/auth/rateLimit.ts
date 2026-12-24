import type { Db } from "mongodb";
import { cols } from "@/domain/collections";
import { RateLimited } from "@/domain/errors";

// Per-session hourly budgets by action class (count lines need far more than other writes).
export const BUDGETS = { general: 60, count: 600, quarantine: 1, catalogue: 10, heartbeat: 300, transfer: 20 } as const; // heartbeat: team stocktakes, own budget so counts never wait on it; transfer: accepts drain the shared suggestion list
export type ActionClass = keyof typeof BUDGETS;
// Per-client-IP hourly budgets, so minting new demo sessions can't reset these limits.
export const IP_BUDGETS: Record<ActionClass, number> = { general: 300, count: 3000, quarantine: 3, catalogue: 5, heartbeat: 1500, transfer: 40 }; // general to heartbeat allow several clerks behind one shop address

const HOUR = 3_600_000;

// Both return the bucket they spent from, for `refund`.
export async function consume(db: Db, sid: string, actionClass: ActionClass, now = Date.now()): Promise<string> {
  return spend(db, `${sid}:${actionClass}`, BUDGETS[actionClass], now);
}

// ipKey: hashed client IP (see hashIp).
export async function consumeIp(db: Db, ipKey: string, actionClass: ActionClass, now = Date.now()): Promise<string> {
  return spend(db, `ip:${ipKey}:${actionClass}`, IP_BUDGETS[actionClass], now);
}

// Gives back what a command spent when it failed on our side.
export async function refund(db: Db, buckets: string[]): Promise<void> {
  if (buckets.length) await cols(db).rateLimits.updateMany({ _id: { $in: buckets } }, { $inc: { count: -1 } });
}

async function spend(db: Db, key: string, limit: number, now: number): Promise<string> {
  const bucket = Math.floor(now / HOUR);
  const doc = await cols(db).rateLimits.findOneAndUpdate(
    { _id: `${key}:${bucket}` },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 2) * HOUR) } },
    { upsert: true, returnDocument: "after" },
  );
  if (doc && doc.count > limit) throw new RateLimited(new Date((bucket + 1) * HOUR));
  return `${key}:${bucket}`;
}
