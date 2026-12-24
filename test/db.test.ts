import { expect, it } from "vitest";
import { getClient } from "@/lib/db";

it("retries the connection after a failed one instead of caching the failure", async () => {
  process.env.MONGODB_URI = "mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=100";
  const first = getClient();
  await expect(first).rejects.toThrow();
  const second = getClient();
  expect(second).not.toBe(first);
  await expect(second).rejects.toThrow();
});
