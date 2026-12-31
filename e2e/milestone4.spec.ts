import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { MongoClient } from "mongodb";

// A clothing product Leeds holds at least 2 sellable units of (ACTIVE batches), read from the e2e database.
async function inStockAtLeeds(): Promise<string> {
  const client = await MongoClient.connect(readFileSync(".data/e2e-mongo-uri", "utf8"));
  try {
    const db = client.db("bb_e2e");
    const active = await db.collection("batches").distinct("_id", { status: "ACTIVE" });
    const [row] = await db.collection<{ _id: string }>("inventory").aggregate<{ _id: string }>([
      { $match: { branchId: "BR-LEE", batchId: { $in: active }, sku: /^CLO-/ } },
      { $group: { _id: "$sku", onHand: { $sum: "$onHand" } } },
      { $match: { onHand: { $gte: 2 } } },
      { $sort: { _id: 1 } },
      { $limit: 1 },
    ]).toArray();
    const product = await db.collection<{ _id: string; name: string }>("products").findOne({ _id: row._id });
    return product!.name;
  } finally {
    await client.close();
  }
}

// Milestone 4: Record sale (clerk), Orders, Stock and Analytics (manager).

test("@phone clerk records a sale and sees short lines marked without system quantities", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Clerk" }).click();
  await page.getByLabel("Branch").selectOption({ label: "Leeds Kirkgate" });
  await page.getByRole("button", { name: "Start counting" }).click();
  await page.waitForURL(/\/count$/);
  await page.getByRole("navigation", { name: "Clerk" }).getByRole("link", { name: "Record sale" }).click();
  await page.waitForURL(/\/sale$/);

  const search = page.getByLabel("Scan or search product");
  await search.fill("Roam City Pram");
  await page.getByRole("list", { name: "Matching products" }).getByRole("button").first().click();
  await expect(page.getByRole("button", { name: /^Record sale £/ })).toBeEnabled();

  // Short stock refuses the whole sale (server response mocked): the line says what the system holds.
  await page.route("**/api/sales", (route) =>
    route.fulfill({ status: 409, json: { error: { code: "INSUFFICIENT_STOCK", message: "x", details: [{ sku: "PRAM-ROAMCITYPRAM-GRAPHITE" }] } } }),
  );
  await search.fill("Roam City Pram · Graphite");
  await page.getByRole("list", { name: "Matching products" }).getByRole("button").first().click(); // second unit of the same line, or a new line
  await page.getByRole("button", { name: /^Record sale £/ }).click();
  await expect(page.getByText("Not enough on record")).toBeVisible();
  await page.unrouteAll();

  // Real sale: drop the short line, sell a product Leeds holds.
  const minus = page.getByRole("button", { name: /^One fewer Roam City Pram/ });
  while (await minus.count()) await minus.first().click();
  const name = await inStockAtLeeds();
  await search.fill(name);
  await page.getByRole("list", { name: "Matching products" }).getByRole("button").filter({ hasText: name }).first().click();
  const record = page.getByRole("button", { name: /^Record sale £/ });
  const label = await record.innerText();
  await record.click();
  await expect(page.getByText(`Sale recorded · ${label.replace("Record sale ", "")}`)).toBeVisible();
  await expect(page.getByRole("region", { name: "Sale" })).toHaveCount(0);
});

test("a low row's Order link opens that branch's supplier order with the product suggested", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: /Manager/ }).click();
  await page.waitForURL(/\/recall/);
  await page.goto("/stock?branch=BR-LEE&low=1");
  const order = page.getByRole("link", { name: /^Order .+ for Leeds Kirkgate$/ }).first();
  const product = (await order.getAttribute("aria-label"))!.replace(/^Order (.+) for Leeds Kirkgate$/, "$1");
  await order.click();
  await page.waitForURL(/\/orders\?branch=BR-LEE&supplier=SUP-/);
  await expect(page.getByLabel("Branch")).toHaveValue("BR-LEE");
  await expect(page.getByRole("region", { name: "New order lines" }).getByRole("checkbox", { name: `Order ${product}` })).toBeChecked();
  await page.goto("/analytics");
  await expect(page.getByRole("link", { name: /^Order .+ for .+$/ }).first()).toHaveAttribute("href", /^\/orders\?branch=BR-[A-Z]+&supplier=SUP-[A-Z]+$/);
});

test("manager sends an order, receives it, and sees stock and analytics", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: /Manager/ }).click();
  await page.waitForURL(/\/recall/);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Orders" }).click();
  await page.waitForURL(/\/orders/);

  await page.getByLabel("Branch").selectOption({ label: "Bristol Cabot" });
  await page.getByLabel("Supplier").selectOption({ label: "Roam Prams" });
  await page.getByRole("button", { name: "Suggest lines" }).click();
  await page.waitForURL(/supplier=SUP-ROAM/);
  const lines = page.getByRole("region", { name: "New order lines" });
  await expect(lines).toBeVisible();
  // Order exactly one known product so the receive step is deterministic.
  for (const box of await lines.getByRole("checkbox").all()) await box.uncheck();
  const add = lines.getByLabel("Add a product");
  if (await add.isVisible()) await add.selectOption({ label: "Glide Compact Stroller · Graphite" });
  else await lines.getByRole("checkbox", { name: "Order Glide Compact Stroller · Graphite" }).check();
  await lines.getByLabel("Quantity of Glide Compact Stroller · Graphite").fill("3");
  await lines.getByRole("button", { name: "Send order · 3 units" }).click();
  await expect(page.getByText(/^Order PO-BRS-\d{8}-\w+ sent\.$/)).toBeVisible();
  const orderId = (await page.getByText(/^Order PO-BRS/).innerText()).split(" ")[1];

  const row = page.getByRole("row", { name: new RegExp(orderId) });
  await expect(row).toContainText("0 of 3");
  await row.getByRole("button", { name: "Receive delivery" }).click();
  const form = page.getByRole("form", { name: `Receive ${orderId}` });
  await form.getByLabel("Units of Glide Compact Stroller · Graphite arrived").fill("2");
  await form.getByLabel("Batch code for Glide Compact Stroller · Graphite").fill("e2e-77");
  await form.getByRole("button", { name: "Record delivery" }).click();
  await expect(row).toContainText("2 of 3");
  await expect(row).toContainText("Part received");
  await expect(row.getByRole("button", { name: "Cancel order" })).toHaveCount(0); // something arrived

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Stock", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Stock · All branches");
  await page.getByLabel("Branch").selectOption({ label: "Bristol Cabot" });
  await page.getByLabel("Product or SKU").fill("Glide Compact Stroller · Graphite");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Stock · Bristol Cabot");
  await expect(page.getByRole("row", { name: /Glide Compact Stroller · Graphite/ })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Analytics" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Analytics · All branches");
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Sales by day/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Late orders/ })).toBeVisible();
});

test("analytics charts each have a name and their data as a table beside them", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: /Manager/ }).click();
  await page.waitForURL(/\/recall/);
  await page.goto("/analytics");
  for (const name of [/^Sales by day, last 28 days/, /^Sales by category/]) {
    const chart = page.getByRole("img", { name });
    await expect(chart).toBeVisible();
    // The table is a sibling (of the chart or its slider), so role="img" does not hide it.
    const table = chart.locator("xpath=following-sibling::div[contains(@class, 'sr-only')]/table");
    await expect(table.locator("caption")).not.toBeEmpty();
    expect(await table.locator("th[scope]").count()).toBeGreaterThan(1);
  }
  // The metric cards switch the chart, by click or arrow key.
  await page.getByRole("tab", { name: /^Items sold/ }).click();
  await expect(page.getByRole("img", { name: /^Items sold by day/ })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("img", { name: /^Average price per item by day/ })).toBeVisible();
  // Keyboard reads a day's value.
  const slider = page.getByRole("slider", { name: "Pick a day on the chart" });
  await slider.focus();
  const latest = await slider.getAttribute("aria-valuetext");
  await page.keyboard.press("ArrowLeft");
  await expect(slider).not.toHaveAttribute("aria-valuetext", latest!);
  // Date ranges are plain links.
  await page.getByRole("navigation", { name: "Date range" }).getByRole("link", { name: "Last 12 months" }).click();
  await expect(page.getByRole("img", { name: /^Sales by week, last 12 months/ })).toBeVisible();
});

test("@phone a scanner's Enter adds the sale line and clears the box", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Clerk" }).click();
  await page.getByLabel("Branch").selectOption({ label: "Leeds Kirkgate" });
  await page.getByRole("button", { name: "Start counting" }).click();
  await page.waitForURL(/\/count$/);
  await page.goto("/sale");
  const search = page.getByLabel("Scan or search product");
  await search.fill("PRAM-ROAMCITYPRAM-GRAPHITE");
  await search.press("Enter");
  await expect(search).toHaveValue("");
  await expect(page.getByLabel(/^Quantity of Roam City Pram/)).toHaveText("1");
});

test("@phone product search says how many match, or that none do", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Clerk" }).click();
  await page.getByLabel("Branch").selectOption({ label: "Leeds Kirkgate" });
  await page.getByRole("button", { name: "Start counting" }).click();
  await page.waitForURL(/\/count$/);
  await page.goto("/sale");
  const search = page.getByLabel("Scan or search product");
  await search.fill("zzzz");
  await expect(page.getByRole("status").filter({ hasText: "No product matches “zzzz”" })).toBeVisible();
  await search.fill("Dreamtime");
  await expect(page.getByRole("status").filter({ hasText: /^\d+ match/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "Matching products" }).getByRole("button").first()).toBeVisible();
});

test("@phone the basket survives a tab switch and a reload, locked after an unknown result", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Clerk" }).click();
  await page.getByLabel("Branch").selectOption({ label: "Leeds Kirkgate" });
  await page.getByRole("button", { name: "Start counting" }).click();
  await page.waitForURL(/\/count$/);
  const tabs = page.getByRole("navigation", { name: "Clerk" });
  await tabs.getByRole("link", { name: "Record sale" }).click();
  const search = page.getByLabel("Scan or search product");
  await search.fill("PRAM-ROAMCITYPRAM-GRAPHITE");
  await search.press("Enter");

  const ids: string[] = [];
  await page.route("**/api/sales", (route) => {
    ids.push(route.request().postDataJSON().commandId);
    return route.fulfill({ status: 500, json: {} });
  });
  await page.getByRole("button", { name: /^Record sale £/ }).click();
  await expect(page.getByRole("button", { name: /^Send again/ })).toBeVisible();

  await tabs.getByRole("link", { name: "Count" }).click();
  await page.waitForURL(/\/count$/);
  await tabs.getByRole("link", { name: "Record sale" }).click();
  await expect(page.getByLabel(/^Quantity of Roam City Pram/)).toHaveText("1");
  await page.reload();
  await expect(search).toBeDisabled();
  await page.getByRole("button", { name: /^Send again/ }).click();
  await expect.poll(() => ids.length).toBe(2);
  expect(ids[1]).toBe(ids[0]);

  // Signing out drops it.
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Clerk" }).click();
  await page.getByLabel("Branch").selectOption({ label: "Leeds Kirkgate" });
  await page.getByRole("button", { name: "Start counting" }).click();
  await page.waitForURL(/\/count$/);
  await tabs.getByRole("link", { name: "Record sale" }).click();
  await expect(page.getByText(/^Scan a label or type/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Sale" })).toHaveCount(0);
});

test("all-branches stock names the low branches, and an empty search says so", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: /Manager/ }).click();
  await page.waitForURL(/\/recall/);
  await page.goto("/stock?low=1");
  const row = page.locator("tbody tr").first();
  await expect(row).toContainText("Low at");
  const link = row.getByRole("link").first();
  const branch = await link.innerText();
  await link.click();
  await page.waitForURL(/\/stock\?branch=BR-[A-Z]+&low=1/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Stock · ${branch}`);
  await page.goto("/stock?q=zzzz");
  await expect(page.getByRole("cell", { name: "No products match “zzzz”." })).toBeVisible();
});

async function clerkAtSale(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Clerk" }).click();
  await page.getByLabel("Branch").selectOption({ label: "Leeds Kirkgate" });
  await page.getByRole("button", { name: "Start counting" }).click();
  await page.waitForURL(/\/count$/);
  await page.getByRole("navigation", { name: "Clerk" }).getByRole("link", { name: "Record sale" }).click();
  await page.waitForURL(/\/sale$/);
}

async function scan(page: Page, code: string) {
  await page.keyboard.type(code);
  await page.keyboard.press("Enter");
}

test("@phone scans keep working after an unmatched code and after a recorded sale", async ({ page }) => {
  await clerkAtSale(page);
  const search = page.getByLabel("Scan or search product");
  await search.focus();
  await scan(page, "PRAM-NOPE"); // not ours: stays selected, so the next scan replaces it
  await scan(page, "PRAM-ROAMCITYPRAM-GRAPHITE");
  await expect(page.getByLabel(/^Quantity of Roam City Pram/)).toHaveText("1");
  await page.route("**/api/sales", (route) => route.fulfill({ json: { result: { total: 100 } } }));
  await page.getByRole("button", { name: /^Record sale £/ }).click();
  await expect(page.getByText("Sale recorded · £1.00")).toBeVisible();
  await expect(search).toBeFocused();
});

test("@phone a sale in flight can't be sent twice, and a refused resend stays locked until sign-in warns", async ({ page }) => {
  await clerkAtSale(page);
  await page.getByLabel("Scan or search product").focus();
  await scan(page, "PRAM-ROAMCITYPRAM-GRAPHITE");

  let answer!: () => void;
  const held = new Promise<void>((r) => (answer = r));
  const ids: string[] = [];
  await page.route("**/api/sales", async (route) => {
    ids.push(route.request().postDataJSON().commandId);
    if (ids.length > 1) return route.fulfill({ status: 403, json: { error: { code: "FORBIDDEN", message: "Sign in to continue" } } });
    await held;
    await route.fulfill({ status: 500, json: {} });
  });
  await page.getByRole("button", { name: /^Record sale £/ }).click();
  const tabs = page.getByRole("navigation", { name: "Clerk" });
  await tabs.getByRole("link", { name: "Count" }).click();
  await page.waitForURL(/\/count$/);
  await tabs.getByRole("link", { name: "Record sale" }).click();
  await expect(page.getByRole("button", { name: "Recording…" })).toBeDisabled();
  answer();

  const again = page.getByRole("button", { name: /^Send again/ });
  await again.click();
  await expect(page.getByRole("alert").filter({ hasText: "may already be recorded" })).toBeVisible();
  await expect(again).toBeEnabled();
  await expect(page.getByLabel("Scan or search product")).toBeDisabled();
  expect(ids).toEqual([ids[0], ids[0]]);

  await page.getByRole("button", { name: "Sign out" }).click();
  await clerkAtSale(page);
  await expect(page.getByRole("alert").filter({ hasText: "An unconfirmed sale was cleared at sign-in" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Sale" })).toHaveCount(0);
});
