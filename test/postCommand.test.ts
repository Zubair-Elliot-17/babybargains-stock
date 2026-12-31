import { afterEach, describe, expect, it, vi } from "vitest";
import { postCommand } from "@/lib/postCommand";

// The commandId survives only while the outcome is unknown, so a retry can only be an identical resend.
const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe("postCommand", () => {
  it("keeps the id when no answer arrives or the server fails, and says the outcome is unknown", async () => {
    const id = { current: "a" };
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await postCommand("/x", {}, id)).toMatchObject({ unknown: true });
    vi.stubGlobal("fetch", reply(500, { error: { code: "INTERNAL" } }));
    expect(await postCommand("/x", {}, id)).toMatchObject({ unknown: true });
    expect(id.current).toBe("a");
  });

  it("rotates the id after a definite answer: success, or a 4xx that stored nothing", async () => {
    const id = { current: "a" };
    vi.stubGlobal("fetch", reply(409, { error: { code: "INSUFFICIENT_STOCK", message: "short", details: [{ sku: "S" }] } }));
    expect(await postCommand("/x", {}, id)).toEqual({ error: "short", code: "INSUFFICIENT_STOCK", details: [{ sku: "S" }] });
    expect(id.current).not.toBe("a");
    const second = id.current;
    vi.stubGlobal("fetch", reply(429, { error: { code: "RATE_LIMITED", message: "slow" } }));
    await postCommand("/x", {}, id);
    expect(id.current).toBe(second); // limited: the same request can be resent and replayed
    vi.stubGlobal("fetch", reply(200, { result: { total: 5 } }));
    expect(await postCommand("/x", {}, id)).toEqual({ result: { total: 5 } });
    expect(id.current).not.toBe(second);
  });
});

it("stays unknown when a resend is rate limited, so the form stays locked", async () => {
  const id = { current: "cmd-1" };
  const limited = reply(429, { error: { code: "RATE_LIMITED", message: "slow" } });
  vi.stubGlobal("fetch", limited);
  expect((await postCommand("/x", {}, id)) as { unknown?: boolean }).not.toHaveProperty("unknown"); // first send: definite
  vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
  await postCommand("/x", {}, id);
  vi.stubGlobal("fetch", limited);
  expect(await postCommand("/x", {}, id)).toMatchObject({ unknown: true });
  expect(id.current).toBe("cmd-1");
});

it("keeps the id when a 200 can't be read, so a resend replays instead of running twice", async () => {
  vi.stubGlobal("fetch", async () => new Response("<html>", { status: 200 }));
  const id = { current: "cmd-1" };
  expect(await postCommand("/x", {}, id)).toMatchObject({ unknown: true });
  expect(id.current).toBe("cmd-1");
  vi.unstubAllGlobals();
});
