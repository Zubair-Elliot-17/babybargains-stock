import { expect, test } from "@playwright/test";

test("an unknown address gets a 404 with a way back", async ({ page }) => {
  const res = await page.goto("/no-such-screen");
  expect(res?.status()).toBe(404);
  await page.getByRole("link", { name: "Go to the start screen" }).click();
  await expect(page).toHaveURL(/\/login/);
});

test("a manager can skip the navigation with the keyboard", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: /Manager/ }).click();
  await page.waitForURL(/\/recall/);
  await page.goto("/stock");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
});
