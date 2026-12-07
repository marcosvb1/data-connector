// Who may reach what: the Gateway's perimeter in front, each member's own
// accounts, queries and syncs kept apart, and no sign-in of the app's own.
import { startRuntime, expect } from "/home/user/oss-new/control/runtime/index.mjs";
import { fakeGateway } from "./fake-gateway.mjs";

async function openDialog(page, trigger) {
  await expect(async () => {
    await trigger.click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

const runtime = await startRuntime(fakeGateway);
try {
  await runtime.assertPrivateAccess(["/", "/query", "/syncs", "/ai", "/api-access"]);

  // Nothing is public.
  expect(runtime.manifest.public ?? []).toEqual([]);
  for (const role of [undefined, "outsider"]) {
    const response = await runtime.fetch("/api/data/ga4?fields=date,sessions&date_preset=last_7d", { role });
    expect([401, 403]).toContain(response.status);
    expect([401, 403]).toContain((await runtime.fetch("/syncs/any", { role })).status);
  }

  // The owner's objects, written straight to the database.
  const db = await runtime.database();
  const now = Date.now();
  await db.batch([
    db.prepare("INSERT INTO accounts (id, user_id, source, external_id, name, created_at) VALUES ('acc-owner', 'owner', 'ga4', '123456', 'Northwind Store', ?)").bind(now),
    db.prepare("INSERT INTO saved_queries (id, user_id, name, source, fields, date_preset, date_from, date_to, account_ids, created_at, updated_at) VALUES ('q-owner', 'owner', 'Owner traffic', 'ga4', '[\"date\",\"sessions\"]', 'last_7d', NULL, NULL, '[]', ?, ?)").bind(now, now),
    db.prepare("INSERT INTO sync_tasks (id, user_id, query_id, name, spreadsheet_id, spreadsheet_name, tab, schedule, active, next_run_at, created_at) VALUES ('t-owner', 'owner', 'q-owner', 'Owner sheet sync', 'sheet-x', 'Owner sheet', 'Data', 'daily', 1, ?, ?)").bind(now + 3600_000, now),
  ]);

  // The owner reaches them.
  const ownerApi = await runtime.fetch("/api/data/ga4?fields=date,sessions&date_preset=last_7d&select_accounts=123456", { role: "owner" });
  expect(ownerApi.status).toBe(200);
  const owner = await (await runtime.context("owner")).newPage();
  await owner.goto("/syncs/t-owner");
  await expect(owner.getByRole("heading", { name: "Owner sheet sync" })).toBeVisible();

  // Another member reads none of them.
  const memberApi = await runtime.fetch("/api/data/ga4?fields=date,sessions&date_preset=last_7d&select_accounts=123456", { role: "member" });
  expect(memberApi.status).toBe(400);
  expect(JSON.stringify(await memberApi.json())).not.toContain("Northwind");

  const member = await (await runtime.context("member")).newPage();
  await member.goto("/");
  await expect(member.getByRole("heading", { name: "Sources" })).toBeVisible();
  await expect(member.getByText("Northwind Store")).toHaveCount(0);
  await member.goto("/query?saved=q-owner");
  await expect(member.getByTestId("saved-missing")).toBeVisible();
  await expect(member.getByText("Owner traffic")).toHaveCount(0);
  await member.goto("/syncs");
  await expect(member.getByText("Owner sheet sync")).toHaveCount(0);
  await member.goto("/syncs/t-owner");
  await expect(member.getByTestId("sync-missing")).toBeVisible();
  await expect(member.getByRole("button", { name: "Run now" })).toHaveCount(0);
  await expect(member.getByRole("button", { name: "Delete" })).toHaveCount(0);

  // A member adds the same account for themselves: ids are unique per member, and the owner's row stays.
  await member.goto("/");
  await openDialog(member, member.getByTestId("source-ga4").getByRole("button", { name: "Add accounts" }));
  const dialog = member.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "Northwind Store (123456)" }).click();
  await dialog.getByRole("button", { name: "Add selected" }).click();
  await expect(member.getByTestId("accounts-table").getByRole("row", { name: /Northwind Store/ })).toBeVisible();
  const rows = await db.prepare("SELECT user_id FROM accounts WHERE external_id = '123456' ORDER BY user_id").all();
  expect(rows.results.map((row) => row.user_id)).toEqual(["member", "owner"]);
  // Removing their own leaves the owner's.
  await member.getByTestId("accounts-table").getByRole("button", { name: "Remove Northwind Store" }).click();
  await member.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(member.getByTestId("accounts-table")).toHaveCount(0);
  expect((await db.prepare("SELECT count(*) AS n FROM accounts WHERE user_id = 'owner'").first()).n).toBe(1);
  expect((await db.prepare("SELECT count(*) AS n FROM sync_tasks WHERE id = 't-owner'").first()).n).toBe(1);

  // No sign-in, sign-up or session of the app's own.
  for (const path of ["/login", "/signin", "/signup", "/register", "/logout", "/password"]) {
    const response = await runtime.fetch(path, { role: "owner" });
    expect(response.status, path).toBe(404);
  }
  const home = await runtime.fetch("/", { role: "member" });
  expect(home.headers.get("set-cookie")).toBeNull();
  expect(await home.text()).not.toMatch(/type="password"/);
} finally {
  await runtime.close();
}
console.log("authorization: ok");
