import { expect, test } from "@playwright/test";

// A committed action whose answer is lost must not read as failed, and a resend must be the same command.
test.use({ serviceWorkers: "block" });

test("a lost quarantine answer locks the form, and the resend is the identical request", async ({ page }) => {
  const sent: string[] = [];
  // Answered here, not by the server: the batch stays active for the recall spec.
  await page.route("**/api/quarantine", async (route) => {
    sent.push(route.request().postData()!);
    if (sent.length === 1) return route.abort();
    await route.fulfill({ json: { result: { alreadyRecalled: false, recalledAt: new Date().toISOString(), pullList: [], units: 3, branches: 1 } } });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: /Manager/ }).click();
  await page.waitForURL(/\/recall\?batch=B-4471/);
  await page.getByRole("button", { name: "Quarantine batch everywhere" }).click();
  const dialog = page.getByRole("dialog");
  const code = dialog.getByLabel("Type B-4471 to confirm");
  await code.fill("b-4471");
  await dialog.getByRole("button", { name: "Quarantine batch" }).click();
  await expect(dialog.getByRole("alert")).toContainText("may have been saved");
  await expect(code).not.toBeEditable();
  await dialog.getByRole("button", { name: "Send again" }).click();
  await expect(dialog.getByRole("heading", { name: "Quarantined 3 units at 1 branch" })).toBeVisible();
  expect(sent[1]).toBe(sent[0]);
});

test("a stocktake submit whose answer is lost shows as submitted, or resends the same command", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Clerk" }).click();
  await page.getByLabel("Branch").selectOption({ label: "Bristol Cabot" });
  await page.getByRole("button", { name: "Start counting" }).click();
  await page.waitForURL(/\/count$/);
  const start = page.getByRole("button", { name: /Start stocktake|Resume stocktake/ });
  const submit = async () => {
    await page.getByRole("button", { name: "Submit stocktake" }).click();
    await page.getByRole("dialog", { name: /not counted/ }).getByRole("button", { name: "Leave out and submit" }).click();
  };

  // Never reached the server: the form holds the request, and "already submitted" on the resend means done.
  const sent: string[] = [];
  await page.route("**/api/stocktakes/*/submit", async (route) => {
    sent.push(route.request().postData()!);
    if (sent.length === 1) return route.abort();
    await route.fulfill({ status: 409, json: { error: { code: "STOCKTAKE_CLOSED", message: "Stocktake was submitted", details: { submittedAt: new Date().toISOString() } } } });
  });
  await start.click();
  await page.waitForURL(/\/count\/ST-/);
  await submit();
  await expect(page.getByText(/may have been saved/)).toBeVisible();
  await page.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByRole("heading", { name: "Stocktake sent to manager" })).toBeVisible();
  expect(sent[1]).toBe(sent[0]);

  // Reached the server, answer lost: the refresh shows it went through.
  await page.unroute("**/api/stocktakes/*/submit");
  await page.route("**/api/stocktakes/*/submit", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await page.reload(); // still OPEN on the server
  await submit();
  await expect(page.getByText(/waiting for manager/)).toBeVisible();
});
