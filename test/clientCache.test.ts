import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALWAYS_FRESH } from "@/app/(manager)/NavLinks";

describe("client router cache", () => {
  it.each(ALWAYS_FRESH)("%s opts out, so a recalled batch is never shown from cache", (href) => {
    expect(readFileSync(`src/app/(manager)${href}/page.tsx`, "utf8")).toMatch(/^export const unstable_dynamicStaleTime = 0;/m);
  });
});
