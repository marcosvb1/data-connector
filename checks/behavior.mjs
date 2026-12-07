// Main paths of every feature, through the packaged release, with a local
// stand-in for the Gateway's provider proxy (checks/fake-gateway.mjs).
import { startRuntime, expect } from "/home/user/oss-new/control/runtime/index.mjs";
import { fakeGateway, fakeState } from "./fake-gateway.mjs";

const json = async (response) => ({ status: response.status, body: await response.json() });
const analyticsCalls = async (runtime) => (await fakeState(runtime, "calls")).filter((c) => c.host === "analyticsdata.googleapis.com").length;

// A control clicked right after navigation may not be hydrated yet: retry until it reacts.
async function pick(page, testId, option) {
  await expect(async () => {
    await page.getByTestId(testId).click();
    await page.getByRole("option", { name: option, exact: true }).click({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}
async function openDialog(page, trigger) {
  await expect(async () => {
    await trigger.click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

// 1. Nothing configured: every source shows its set-up state and can't be added.
{
  const runtime = await startRuntime();
  try {
    const page = await (await runtime.context("member")).newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sources" })).toBeVisible();
    for (const key of ["ga4", "gsc", "stripe", "shopify"]) {
      const card = page.getByTestId(`source-${key}`);
      await expect(card.getByTestId("source-status")).toHaveText(/Needs setup|Connect/);
      await expect(card.getByRole("button", { name: "Add accounts" })).toHaveCount(0);
    }
    await page.goto("/syncs");
    await expect(page.getByTestId("sheets-connect")).toBeVisible();
  } finally {
    await runtime.close();
  }
}

const runtime = await startRuntime(fakeGateway);
try {
  const context = await runtime.context("owner");
  const page = await context.newPage();

  // F001: catalogue, add accounts from each source, remove one.
  await page.goto("/");
  await runtime.assertBackLink(page);
  for (const key of ["ga4", "gsc", "stripe", "shopify"]) {
    await expect(page.getByTestId(`source-${key}`).getByTestId("source-status")).toHaveText("Ready");
  }
  await openDialog(page, page.getByTestId("source-ga4").getByRole("button", { name: "Add accounts" }));
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "Northwind Store (123456)" }).click();
  await dialog.getByRole("checkbox", { name: "Northwind Blog (654321)" }).click();
  await dialog.getByRole("button", { name: "Add selected" }).click();
  await expect(dialog).toBeHidden();
  const accounts = page.getByTestId("accounts-table");
  await expect(accounts.getByRole("row", { name: /Northwind Store/ })).toContainText("123456");

  await openDialog(page, page.getByTestId("source-gsc").getByRole("button", { name: "Add accounts" }));
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /northwind\.example/ }).click();
  await dialog.getByRole("button", { name: "Add selected" }).click();
  await expect(dialog).toBeHidden();

  await openDialog(page, page.getByTestId("source-stripe").getByRole("button", { name: "Add accounts" }));
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /Northwind Payments/ }).click();
  await dialog.getByRole("button", { name: "Add selected" }).click();
  await expect(dialog).toBeHidden();

  await openDialog(page, page.getByTestId("source-shopify").getByRole("button", { name: "Add accounts" }));
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Store address").fill("northwind-goods.myshopify.com");
  await dialog.getByRole("button", { name: "Find store" }).click();
  await dialog.getByRole("checkbox", { name: /Northwind Goods/ }).click();
  await dialog.getByRole("button", { name: "Add selected" }).click();
  await expect(dialog).toBeHidden();
  await expect(accounts.getByRole("row")).toHaveCount(6); // header + 5

  // The same account again is not offered twice.
  await openDialog(page, page.getByTestId("source-ga4").getByRole("button", { name: "Add accounts" }));
  dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { name: "Northwind Store (123456)" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await accounts.getByRole("button", { name: "Remove Northwind Blog" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(accounts.getByRole("row", { name: /Northwind Blog/ })).toHaveCount(0);
  await expect(accounts.getByRole("row")).toHaveCount(5);

  // F003: the data API, from the member's own accounts.
  let r = await json(await runtime.fetch("/api/data/ga4?fields=date,sessions,users&date_preset=last_7d", { role: "owner" }));
  expect(r.status).toBe(200);
  expect(r.body.data).toHaveLength(7);
  expect(Object.keys(r.body.data[0]).sort()).toEqual(["date", "sessions", "users"]);
  expect(typeof r.body.data[0].sessions).toBe("number");

  const csv = await runtime.fetch("/api/data/ga4?fields=date,sessions&date_preset=last_7d&format=csv", { role: "owner" });
  expect(csv.status).toBe(200);
  expect(csv.headers.get("content-type")).toContain("text/csv");
  const lines = (await csv.text()).trim().split(/\r?\n/);
  expect(lines[0]).toBe("date,sessions");
  expect(lines).toHaveLength(8);

  r = await json(await runtime.fetch("/api/data/ga4?fields=date,bogus_metric&date_preset=last_7d", { role: "owner" }));
  expect(r.status).toBe(400);
  expect(r.body.error).toContain("bogus_metric");
  r = await json(await runtime.fetch("/api/data/myspace?fields=date", { role: "owner" }));
  expect(r.status).toBe(400);
  expect(r.body.error).toContain("myspace");
  r = await json(await runtime.fetch("/api/data/ga4?date_preset=last_7d", { role: "owner" }));
  expect(r.status).toBe(400);
  expect(r.body.error).toContain("fields");

  r = await json(await runtime.fetch("/api/data/ga4?fields=date,sessions&date_preset=last_7d&select_accounts=999", { role: "owner" }));
  expect(r.status).toBe(400);
  expect(r.body.error).toContain("123456");
  r = await json(await runtime.fetch("/api/data/ga4?fields=date,sessions&date_preset=last_7d&select_accounts=999,123456", { role: "owner" }));
  expect(r.status).toBe(200);
  expect(r.body.data).toHaveLength(7);

  r = await json(await runtime.fetch("/api/data/ga4?fields=date,sessions&date_from=2026-03-01&date_to=2026-03-03", { role: "owner" }));
  expect(r.body.data.map((row) => row.date)).toEqual(["2026-03-01", "2026-03-02", "2026-03-03"]);

  r = await json(await runtime.fetch("/api/data/all?fields=date,source,sessions,clicks,revenue&date_preset=yesterday", { role: "owner" }));
  expect(r.status).toBe(200);
  expect(new Set(r.body.data.map((row) => row.source))).toEqual(new Set(["ga4", "gsc", "stripe", "shopify"]));
  r = await json(await runtime.fetch("/api/data/all?fields=date,sessions&date_preset=yesterday&select_accounts=ga4__123456", { role: "owner" }));
  expect(r.body.data).toHaveLength(1);
  expect(r.body.data[0].source).toBe("ga4");

  // The cache: a repeat is served without a fetch, refresh and a 6-hour-old entry refetch.
  const query = "/api/data/ga4?fields=date,country,sessions&date_preset=last_30d";
  await runtime.fetch(query, { role: "owner" });
  const before = await analyticsCalls(runtime);
  expect((await runtime.fetch(query, { role: "owner" })).status).toBe(200);
  expect(await analyticsCalls(runtime)).toBe(before);
  await runtime.fetch(`${query}&refresh=true`, { role: "owner" });
  expect(await analyticsCalls(runtime)).toBe(before + 1);
  await (await runtime.database()).prepare("UPDATE query_cache SET fetched_at = fetched_at - 7 * 3600 * 1000").run();
  await runtime.fetch(query, { role: "owner" });
  expect(await analyticsCalls(runtime)).toBe(before + 2);

  r = await json(await runtime.fetch("/api/data/ga4?fields=date,sessions&date_preset=last_7d", { role: "member" }));
  expect(r.status).toBe(400);
  expect(r.body.error).toMatch(/Sources page/);

  // F002: build, preview, sort, page, save, reopen, edit, delete.
  await page.goto("/query");
  await pick(page, "source-select", "Google Analytics 4");
  await page.getByRole("checkbox", { name: "date", exact: true }).check();
  await page.getByRole("checkbox", { name: "country", exact: true }).check();
  await page.getByRole("checkbox", { name: "sessions", exact: true }).check();
  await page.getByRole("checkbox", { name: "users", exact: true }).check();
  await pick(page, "date-select", "Last 30 days");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("row-count")).toHaveText("60 rows");
  const table = page.getByTestId("preview-table");
  await expect(table.getByRole("columnheader")).toHaveText([/date/, /country/, /sessions/, /users/]);
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 3")).toBeVisible();
  await table.getByRole("button", { name: "Sort by sessions" }).click();
  await table.getByRole("button", { name: "Sort by sessions" }).click();
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  const firstTwo = await table.locator("tbody tr").evaluateAll((rows) => rows.slice(0, 2).map((row) => Number(row.children[2].textContent.replaceAll(",", ""))));
  expect(firstTwo[0]).toBeGreaterThanOrEqual(firstTwo[1]);

  const callsBeforeRefresh = await analyticsCalls(runtime);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(() => analyticsCalls(runtime)).toBe(callsBeforeRefresh + 1);

  await page.getByRole("button", { name: "Save", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Traffic by country");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  const saved = page.getByTestId("saved-queries");
  await expect(saved.getByRole("link", { name: "Traffic by country" })).toBeVisible();

  // Per-source errors with All sources: Search Console has no "sessions".
  await page.goto("/query");
  await pick(page, "source-select", "All sources");
  await page.getByRole("checkbox", { name: "date", exact: true }).check();
  await page.getByRole("checkbox", { name: "clicks", exact: true }).check();
  await page.getByRole("checkbox", { name: "revenue", exact: true }).check();
  await pick(page, "date-select", "Yesterday");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-table").getByRole("columnheader").first()).toHaveText(/source/);
  await expect(page.getByTestId("row-count")).toHaveText(/\d+ rows/);

  // Reopen and edit the saved query.
  await page.getByTestId("saved-queries").getByRole("link", { name: "Traffic by country" }).click();
  await expect(page.getByRole("checkbox", { name: "country", exact: true })).toBeChecked();
  await page.getByRole("checkbox", { name: "users", exact: true }).uncheck();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Query saved")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "users", exact: true })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "sessions", exact: true })).toBeChecked();

  // F003 in the app: the ready URL for the open query, on the app's own host.
  await page.getByRole("link", { name: "API URL" }).click();
  const apiUrl = page.getByTestId("api-url");
  await expect(apiUrl).toContainText(`${runtime.hostname}/api/data/ga4?`);
  await expect(apiUrl).toContainText("fields=date%2Ccountry%2Csessions");
  const href = new URL((await apiUrl.textContent()).trim());
  expect(href.hostname).toBe(runtime.hostname);
  const viaApi = await json(await runtime.fetch(href.pathname + href.search, { role: "owner" }));
  expect(viaApi.status).toBe(200);
  expect(viaApi.body.data).toHaveLength(60);

  // A second saved query to delete.
  await page.goto("/query");
  await pick(page, "source-select", "Stripe");
  await page.getByRole("checkbox", { name: "date", exact: true }).check();
  await page.getByRole("checkbox", { name: "revenue", exact: true }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Old revenue");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(saved.getByRole("link", { name: "Old revenue" })).toBeVisible();
  await saved.getByRole("button", { name: "Delete Old revenue" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(saved.getByRole("link", { name: "Old revenue" })).toHaveCount(0);

  // F004: a sync task to a spreadsheet tab, run now, backfill, schedule, pause.
  await page.goto("/syncs");
  await openDialog(page, page.getByRole("button", { name: "New sync" }));
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Country traffic to Sheets");
  await pick(page, "query-select", "Traffic by country");
  await pick(page, "spreadsheet-select", "Northwind weekly report");
  await dialog.getByLabel("Tab").fill("Traffic");
  await pick(page, "schedule-select", "Hourly");
  await dialog.getByRole("button", { name: "Create sync" }).click();
  await expect(page.getByRole("heading", { name: "Country traffic to Sheets" })).toBeVisible();
  await expect(page.getByTestId("next-run")).not.toHaveText("");

  await page.getByRole("button", { name: "Run now" }).click();
  const runs = page.getByTestId("runs-table");
  await expect(runs.getByRole("row", { name: /Manual/ })).toContainText("Succeeded", { timeout: 20_000 });
  await expect(runs.getByRole("row", { name: /Manual/ })).toContainText("60");
  let written = (await fakeState(runtime, "sheets"))["sheet-northwind-weekly"].Traffic;
  expect(written[0]).toEqual(["date", "country", "sessions"]);
  expect(written).toHaveLength(61);

  await openDialog(page, page.getByRole("button", { name: "Backfill" }));
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("From").fill("2026-01-01");
  await dialog.getByLabel("To").fill("2026-01-10");
  await dialog.getByRole("button", { name: "Start backfill" }).click();
  await expect(runs.getByRole("row", { name: /Backfill/ })).toContainText("Succeeded", { timeout: 20_000 });
  await expect(runs.getByRole("row", { name: /Backfill/ })).toContainText("20");
  written = (await fakeState(runtime, "sheets"))["sheet-northwind-weekly"].Traffic;
  expect(written[1][0]).toBe("2026-01-01");
  expect(written).toHaveLength(21);

  const taskId = new URL(page.url()).pathname.split("/").pop();
  const db = await runtime.database();
  await db.prepare("UPDATE sync_tasks SET next_run_at = ? WHERE id = ?").bind(Date.now() - 60_000, taskId).run();
  await runtime.scheduled("* * * * *");
  await expect.poll(async () => (await db.prepare("SELECT status FROM sync_runs WHERE task_id = ? AND kind = 'scheduled'").bind(taskId).all()).results.map((x) => x.status), { timeout: 20_000 }).toEqual(["succeeded"]);
  const next = (await db.prepare("SELECT next_run_at FROM sync_tasks WHERE id = ?").bind(taskId).first()).next_run_at;
  expect(next).toBeGreaterThan(Date.now());
  await page.reload();
  await expect(runs.getByRole("row", { name: /Scheduled/ })).toContainText("Succeeded");

  // Paused: a due run doesn't happen.
  await page.getByRole("switch", { name: "Active" }).click();
  await expect(page.getByTestId("task-state")).toHaveText("Paused");
  await db.prepare("UPDATE sync_tasks SET next_run_at = ? WHERE id = ?").bind(Date.now() - 60_000, taskId).run();
  await runtime.scheduled("* * * * *");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect((await db.prepare("SELECT count(*) AS n FROM sync_runs WHERE task_id = ? AND kind = 'scheduled'").bind(taskId).first()).n).toBe(1);

  // F005: the AI page lists the tools and the address.
  await page.goto("/ai");
  for (const tool of ["list_sources", "list_accounts", "list_fields", "query_data", "list_saved_queries", "run_saved_query"]) {
    await expect(page.getByTestId("tools").getByText(tool, { exact: true })).toBeVisible();
  }
  await expect(page.getByTestId("mcp-url")).toHaveText("https://gateway.test/mcp");

  // Deleting a task removes it and its runs.
  await page.goto(`/syncs/${taskId}`);
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { name: "Sheet syncs" })).toBeVisible();
  expect((await db.prepare("SELECT count(*) AS n FROM sync_runs WHERE task_id = ?").bind(taskId).first()).n).toBe(0);

  // Phone-sized smoke.
  const phone = await (await runtime.context("owner", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
  await phone.goto("/query");
  await expect(phone.getByRole("heading", { name: "Query" })).toBeVisible();
  await expect(phone.getByRole("button", { name: "Run" })).toBeVisible();
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  // The picture: a saved query's preview.
  await page.goto("/query");
  await page.getByTestId("saved-queries").getByRole("link", { name: "Traffic by country" }).click();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("row-count")).toHaveText("60 rows");
  await runtime.screenshot(page);
} finally {
  await runtime.close();
}
console.log("behavior: ok");
