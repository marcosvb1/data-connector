import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

// An in-memory SQLite with the app's migrations stands in for D1.
const testDb = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/db", () => ({
  get db() {
    return testDb.current;
  },
}));

vi.mock("@/server/gateway", () => ({ SourceError: class extends Error {} }));
vi.mock("@/server/providers", () => ({ fetchRows: async () => [] }));

const forms = await import("./forms");
const { listAccounts } = await import("./accounts");
const { runQuery } = await import("./data");

beforeAll(async () => {
  const db = drizzle(createClient({ url: ":memory:" }), { schema });
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
  });
  testDb.current = db;
});

// What form-builder's src/server/connector.ts emits.
const event = {
  form_id: "form-1",
  form_title: "Contato",
  owner_id: "alice",
  response_id: "resp-1",
  submitted_at: "2026-12-10T12:00:00.000Z",
  score: 4,
  ending: "Obrigado",
  email: "ana@x.com",
  name: "Ana",
  answers: [
    ["Seu nome", "Ana"],
    ["Conte mais", "oi"],
  ],
  hidden: [["utm_source", "ig"]],
  truncated: false,
};

describe("the forms source", () => {
  it("keeps each response once, under the form's owner, and files the form as an account", async () => {
    expect(await forms.receiveFormResponse(event)).toBe(true);
    expect(await forms.receiveFormResponse(event)).toBe(false);
    await forms.receiveFormResponse({ ...event, response_id: "resp-2", form_title: "Contato v2" });
    expect(await forms.receiveFormResponse({ nope: true })).toBe(false);

    const owned = await listAccounts("alice", "forms");
    expect(owned).toMatchObject([{ externalId: "form-1", name: "Contato v2" }]);
    expect(await listAccounts("bob", "forms")).toEqual([]);
  });

  it("answers queries like any other source, only for its owner", async () => {
    const result = await runQuery("alice", undefined, {
      source: "forms",
      fields: ["date", "email", "answers", "responses"],
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      accounts: [],
    });
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toEqual({
      date: "2026-12-10",
      email: "ana@x.com",
      answers: "Seu nome: Ana\nConte mais: oi",
      responses: 1,
    });
    await expect(
      runQuery("bob", undefined, { source: "forms", fields: ["email"], datePreset: "last_30d", accounts: [] }),
    ).rejects.toThrow(/No connected accounts/);
  });
});
