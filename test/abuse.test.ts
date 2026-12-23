import { expect, it, vi } from "vitest";
import { IP_BUDGETS } from "@/auth/rateLimit";
import { suggestBatchCodes } from "@/domain/ledger/read";

it("an oversized batch code costs no queries", async () => {
  const collection = vi.fn(() => ({ distinct: async () => [] }));
  expect(await suggestBatchCodes({ collection } as never, "Z".repeat(10_000))).toEqual([]);
  expect(collection).not.toHaveBeenCalled();
});

it("every write class has a per-IP budget, so new sessions can't reset the limits", () => {
  expect(Object.keys(IP_BUDGETS).sort()).toEqual(["catalogue", "count", "general", "heartbeat", "quarantine", "transfer"]);
});
