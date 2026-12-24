import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSession } from "@/auth/session";
import { requireClerkPage } from "@/lib/clerkPage";

let token: string | undefined;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (token ? { value: token } : undefined) }) }));

const toLogin = { digest: expect.stringContaining(";/login;") };

beforeEach(() => {
  token = undefined;
});

describe("requireClerkPage", () => {
  it("sends a missing, expired, manager or branchless session to sign-in", async () => {
    await expect(requireClerkPage()).rejects.toMatchObject(toLogin);
    token = createSession("clerk", "BR-LEE", Date.now() - 9 * 3_600_000).token;
    await expect(requireClerkPage()).rejects.toMatchObject(toLogin);
    token = createSession("manager").token;
    await expect(requireClerkPage()).rejects.toMatchObject(toLogin);
    token = createSession("clerk").token;
    await expect(requireClerkPage()).rejects.toMatchObject(toLogin);
  });

  it("returns a clerk's session with its branch", async () => {
    token = createSession("clerk", "BR-LEE").token;
    expect(await requireClerkPage()).toMatchObject({ role: "clerk", branchId: "BR-LEE" });
  });
});
