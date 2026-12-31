import { expect, test, type Page } from "@playwright/test";

async function signInManager(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: /Manager/ }).click();
  await page.waitForURL(/\/recall/);
}

// Page width, and any table wider than the screen (Stock and Orders tables sit in their own scroll box).
const overflow = (page: Page) =>
  page.evaluate(() => Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll("table")].map((t) => t.getBoundingClientRect().right)) - window.innerWidth);

test("@phone every manager screen fits the width, with no sideways scroll", async ({ page }) => {
  await signInManager(page);
  for (const path of ["/recall", "/stock", "/stocktakes", "/stocktakes?tab=APPROVED", "/transfers", "/orders", "/orders?branch=BR-BRS&supplier=SUP-OAK", "/analytics", "/trends"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    expect(await overflow(page), path).toBeLessThanOrEqual(0);
  }
  await page.goto("/stocktakes?tab=APPROVED");
  await page.getByRole("link", { name: "View", exact: true }).first().click();
  await page.waitForURL(/\/stocktakes\/ST-/);
  expect(await overflow(page), "stocktake review").toBeLessThanOrEqual(0);
  // "/stocktakes/…" starts with "/stock": only Stocktakes may be the current page.
  const current = page.getByRole("navigation", { name: "Main" }).locator('[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute("href", "/stocktakes");
});

test("@phone analytics fits the width with filters, and nothing animates under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signInManager(page);
  await page.goto("/analytics?branch=BR-BEL&category=pram");
  await expect(page.locator("h1")).toHaveText(/Analytics · .+ · Prams/);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Stock", exact: true }).hover();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("@phone transfers lists suggestions as cards and opens the review sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "cards are the phone layout");
  await signInManager(page);
  await page.goto("/transfers");
  const first = page.locator("tbody tr").first();
  await expect(first).toBeVisible();
  await expect(page.locator("thead")).toBeHidden(); // stacked cards, not a squeezed table
  const row = (await first.boundingBox())!;
  expect(row.x + row.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await first.getByRole("button", { name: /^Review transfer of/ }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const box = (await sheet.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

test("@phone sign-in with no network shows the retry message and frees the buttons", async ({ page }) => {
  await page.goto("/login");
  await page.route("**/api/session", (route) => route.abort("failed"));
  const manager = page.getByRole("button", { name: /Manager/ });
  await manager.click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't sign in. Retry" })).toBeVisible();
  await expect(manager).toBeEnabled();
});

test("@phone every nav destination is on screen at once, with 44px targets", async ({ page }) => {
  await signInManager(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/trends", "/recall"]) {
      await page.goto(path);
      const links = nav.getByRole("listitem").getByRole("link");
      await expect(links).toHaveCount(7);
      for (const link of await links.all()) {
        await expect(link).toBeInViewport({ ratio: 1 });
        const box = (await link.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        // The label (and the Stocktakes badge) stays inside its own cell.
        expect(await link.evaluate((a) => a.scrollWidth - a.clientWidth), `${await link.innerText()} at ${width}`).toBeLessThanOrEqual(0);
      }
      await expect(nav.locator('[aria-current="page"]')).toHaveAttribute("href", path);
      // Page scroll only: wide data tables scroll inside their own box.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${path} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
});

test("@phone trends has no blank stretch below its content", async ({ page }) => {
  await signInManager(page);
  await page.goto("/trends");
  await expect(page.getByRole("heading", { name: "Related products · rising" })).toBeVisible();
  // The content's own bottom padding (96px) is all that may follow the last panel.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - (document.querySelector("main")!.getBoundingClientRect().bottom + window.scrollY))).toBeLessThanOrEqual(1);
});
