import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { callTool, listTools } from "@every-app/sdk/testing";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

// The tools called the way the Gateway calls them for an AI client, over
// an in-memory SQLite with the app's migrations. Provider calls answer
// from a small fixed GA4 report.
const testDb = vi.hoisted(() => ({ current: null as unknown }));
const calls = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/db", () => ({
  get db() {
    return testDb.current;
  },
}));
vi.mock("@/server/gateway", () => {
  class SourceError extends Error {}
  return {
    SourceError,
    KOMMO_PROVIDERS: ["kommo-passei", "kommo-imei"],
    providerState: async (provider: string) => (provider === "google-data" ? "ready" : "needs_setup"),
    connectLink: () => null,
    callProvider: async (_provider: string, _who: unknown, url: string, init?: RequestInit) => {
      calls.count++;
      if (url.includes(":runReport")) {
        const body = JSON.parse(String(init?.body));
        const { startDate } = body.dateRanges[0];
        const rows = [0, 1, 2].map((i) => ({
          dimensionValues: [{ value: startDate.replaceAll("-", "").slice(0, 6) + String(10 + i) }],
          metricValues: body.metrics.map(() => ({ value: String(100 + i) })),
        }));
        return { rows, rowCount: rows.length };
      }
      throw new SourceError("unexpected call");
    },
  };
});

const { tools } = await import("./tools");
const { runQuery, CACHE_MAX_AGE_MS } = await import("@/server/data");
const { addAccounts } = await import("@/server/accounts");
const { saveQuery } = await import("@/server/savedQueries");

const text = (response: unknown) =>
  JSON.parse((response as { result: { content: { text: string }[] } }).result.content[0]!.text);

beforeAll(async () => {
  const db = drizzle(createClient({ url: ":memory:" }), { schema });
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
  testDb.current = db;
  await addAccounts("ana", "ga4", [{ externalId: "111", name: "Ana's site" }]);
});

describe("tools", () => {
  it("lists the six read tools and the brand tool", async () => {
    const { tools: listed } = await listTools(tools);
    expect(listed.map(({ name, risk }) => [name, risk])).toEqual([
      ["list_accounts", "read"],
      ["list_fields", "read"],
      ["list_saved_queries", "read"],
      ["list_sources", "read"],
      ["query_data", "read"],
      ["run_saved_query", "read"],
      ["update_account_brand", "write"],
    ]);
  });

  it("lists sources with their set-up state and a source's fields", async () => {
    const sources = text(await callTool(tools, "list_sources", {}, { user: { id: "ana" } }));
    expect(sources).toContainEqual({ source: "ga4", name: "Google Analytics 4", state: "ready" });
    expect(sources).toContainEqual({ source: "stripe", name: "Stripe", state: "needs_setup" });
    expect(sources).toContainEqual({ source: "kommo", name: "Kommo", state: "needs_setup" });
    const fields = text(await callTool(tools, "list_fields", { source: "gsc" }, { user: { id: "ana" } }));
    expect(fields).toContainEqual({ field: "clicks", kind: "metric" });
  });

  it("lists only the caller's accounts", async () => {
    expect(text(await callTool(tools, "list_accounts", {}, { user: { id: "ana" } }))).toEqual([
      expect.objectContaining({ source: "ga4", account_id: "111", name: "Ana's site", brand: null }),
    ]);
    expect(text(await callTool(tools, "list_accounts", {}, { user: { id: "bo" } }))).toEqual([]);
  });

  it("queries the caller's data, capped at the limit", async () => {
    const answer = text(
      await callTool(
        tools,
        "query_data",
        { source: "ga4", fields: ["date", "sessions"], date_from: "2026-02-01", date_to: "2026-02-28", limit: 2 },
        { user: { id: "ana" } },
      ),
    );
    expect(answer.totalRows).toBe(3);
    expect(answer.rows).toEqual([
      { date: "2026-02-10", sessions: 100 },
      { date: "2026-02-11", sessions: 101 },
    ]);
    expect(answer.truncated).toBe(true);
  });

  it("refuses a query over accounts the caller doesn't have", async () => {
    const response = await callTool(
      tools,
      "query_data",
      { source: "ga4", fields: ["date", "sessions"], date_preset: "last_7d" },
      { user: { id: "bo" } },
    );
    expect(JSON.stringify(response)).toContain("No connected accounts");
    const unknown = await callTool(
      tools,
      "query_data",
      { source: "ga4", fields: ["date", "nope"] },
      { user: { id: "ana" } },
    );
    expect(JSON.stringify(unknown)).toContain("nope");
  });

  it("runs only the caller's saved queries", async () => {
    const saved = await saveQuery("ana", {
      name: "Feb sessions",
      spec: { source: "ga4", fields: ["date", "sessions"], dateFrom: "2026-02-01", dateTo: "2026-02-28", accounts: [] },
    });
    const listed = text(await callTool(tools, "list_saved_queries", {}, { user: { id: "ana" } }));
    expect(listed.map((q: { name: string }) => q.name)).toEqual(["Feb sessions"]);
    expect(text(await callTool(tools, "list_saved_queries", {}, { user: { id: "bo" } }))).toEqual([]);

    const ran = text(await callTool(tools, "run_saved_query", { id: saved!.id }, { user: { id: "ana" } }));
    expect(ran.name).toBe("Feb sessions");
    expect(ran.rows).toHaveLength(3);
    const refused = await callTool(tools, "run_saved_query", { id: saved!.id }, { user: { id: "bo" } });
    expect(JSON.stringify(refused)).toContain("No saved query with that id");
  });
});

describe("the query cache", () => {
  const spec = { source: "ga4", fields: ["date", "users"], dateFrom: "2026-03-01", dateTo: "2026-03-31", accounts: [] };

  it("serves a repeat from the cache, and refetches after six hours or on refresh", async () => {
    const start = Date.now();
    const first = await runQuery("ana", undefined, spec, { now: start });
    expect(first.cached).toBe(false);
    const before = calls.count;
    const again = await runQuery("ana", undefined, spec, { now: start + 1000 });
    expect(again.cached).toBe(true);
    expect(again.rows).toEqual(first.rows);
    expect(calls.count).toBe(before);
    await runQuery("ana", undefined, spec, { now: start + 2000, refresh: true });
    expect(calls.count).toBe(before + 1);
    const stale = await runQuery("ana", undefined, spec, { now: start + 2000 + CACHE_MAX_AGE_MS + 1 });
    expect(stale.cached).toBe(false);
    expect(calls.count).toBe(before + 2);
  });

  it("keeps each member's cache apart", async () => {
    await addAccounts("bo", "ga4", [{ externalId: "111", name: "Bo's copy" }]);
    const bo = await runQuery("bo", undefined, spec);
    expect(bo.cached).toBe(false);
  });

  it("ignores unknown account ids among known ones and refuses only unknown ones", async () => {
    const some = await runQuery("ana", undefined, { ...spec, accounts: ["111", "999"] });
    expect(some.rows.length).toBe(3);
    await expect(runQuery("ana", undefined, { ...spec, accounts: ["999"] })).rejects.toThrow("111 (Ana's site)");
  });
});
