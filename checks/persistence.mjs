// Accounts, saved queries, sync tasks, their runs and the query cache survive a restart.
import { startRuntime, expect } from "/home/user/oss-new/control/runtime/index.mjs";
import { fakeGateway, fakeState } from "./fake-gateway.mjs";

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

const runtime = await startRuntime(fakeGateway);
try {
  let page = await (await runtime.context("member")).newPage();
  await page.goto("/");
  await openDialog(page, page.getByTestId("source-gsc").getByRole("button", { name: "Add accounts" }));
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /northwind\.example/ }).click();
  await dialog.getByRole("button", { name: "Add selected" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/query");
  await pick(page, "source-select", "Google Search Console");
  await page.getByRole("checkbox", { name: "date", exact: true }).check();
  await page.getByRole("checkbox", { name: "query", exact: true }).check();
  await page.getByRole("checkbox", { name: "clicks", exact: true }).check();
  await pick(page, "date-select", "Last 7 days");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("row-count")).toHaveText("14 rows");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Search clicks by query");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("saved-queries").getByRole("link", { name: "Search clicks by query" })).toBeVisible();

  await page.goto("/syncs");
  await openDialog(page, page.getByRole("button", { name: "New sync" }));
  await page.getByRole("dialog").getByLabel("Name").fill("Search clicks daily");
  await pick(page, "query-select", "Search clicks by query");
  await page.getByRole("dialog").getByLabel("Spreadsheet ID").fill("sheet-by-id");
  await page.getByRole("dialog").getByLabel("Tab").fill("Clicks");
  await page.getByRole("dialog").getByRole("button", { name: "Create sync" }).click();
  await expect(page.getByRole("heading", { name: "Search clicks daily" })).toBeVisible();
  await page.getByRole("button", { name: "Run now" }).click();
  await expect(page.getByTestId("runs-table").getByRole("row", { name: /Manual/ })).toContainText("Succeeded", { timeout: 20_000 });
  const syncUrl = page.url();

  await runtime.restart();

  page = await (await runtime.context("member")).newPage();
  await page.goto("/");
  await expect(page.getByTestId("accounts-table")).toContainText("https://northwind.example/");
  await page.goto("/query");
  await page.getByTestId("saved-queries").getByRole("link", { name: "Search clicks by query" }).click();
  await expect(page.getByRole("checkbox", { name: "query", exact: true })).toBeChecked();
  // The cached preview is served without a new call.
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("row-count")).toHaveText("14 rows");
  expect((await fakeState(runtime, "calls")).filter((call) => call.path.includes("searchAnalytics"))).toHaveLength(0);

  await page.goto(syncUrl);
  await expect(page.getByRole("heading", { name: "Search clicks daily" })).toBeVisible();
  await expect(page.getByTestId("runs-table").getByRole("row", { name: /Manual/ })).toContainText("Succeeded");
  await expect(page.getByTestId("runs-table").getByRole("row", { name: /Manual/ })).toContainText("14");
} finally {
  await runtime.close();
}
console.log("persistence: ok");
