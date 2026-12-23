import { describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const answers = vi.hoisted(() => ({ next: [] as unknown[] }));
vi.mock("@/server/gateway", () => ({
  SourceError: class SourceError extends Error {},
  callProvider: async (_provider: string, _who: unknown, url: string) => {
    calls.push(url);
    return answers.next.shift();
  },
}));

const s = await import("./supabase");

const openapi = {
  definitions: {
    leads: {
      properties: {
        id: { format: "uuid", type: "string" },
        created_at: { format: "timestamp with time zone", type: "string" },
        origem: { format: "text", type: "string" },
        valor: { format: "numeric", type: "number" },
        dados: { format: "jsonb" },
      },
    },
    config: { properties: { chave: { format: "text", type: "string" } } },
  },
};

describe("supabase source", () => {
  it("reads a project address in any form", () => {
    expect(
      s.normalizeSupabaseHost(
        "https://teatcymxtyawymtpvsld.supabase.co/rest/v1",
      ),
    ).toBe("teatcymxtyawymtpvsld.supabase.co");
    expect(s.normalizeSupabaseHost("teatcymxtyawymtpvsld")).toBe(
      "teatcymxtyawymtpvsld.supabase.co",
    );
    expect(s.normalizeSupabaseHost("not a host")).toBeNull();
  });

  it("lists only tables with a date column, as host/table", async () => {
    answers.next.push(openapi);
    expect(
      await s.listSupabaseTables("teatcymxtyawymtpvsld", undefined),
    ).toEqual([
      { externalId: "teatcymxtyawymtpvsld.supabase.co/leads", name: "leads" },
    ]);
  });

  it("offers text columns as dimensions and numbers as sums", () => {
    const columns = [
      { name: "id", format: "uuid", type: "string" },
      {
        name: "created_at",
        format: "timestamp with time zone",
        type: "string",
      },
      { name: "valor", format: "numeric", type: "number" },
      { name: "dados", format: "jsonb", type: "" },
      { name: "date", format: "text", type: "string" },
    ];
    expect(s.tableFields(columns).map((f) => f.key)).toEqual([
      "id",
      "rows",
      "sum_valor",
    ]);
  });

  it("dates a timestamptz in Brasília and filters the range there", () => {
    const column = {
      name: "created_at",
      format: "timestamp with time zone",
      type: "string",
    };
    expect(s.dayOf("2026-12-21T02:30:00+00:00", column)).toBe("2026-12-20");
    expect(
      s.rangeFilter(column, { from: "2026-12-01", to: "2026-12-20" }),
    ).toEqual([
      "created_at=gte.2026-12-01T00%3A00%3A00-03%3A00",
      "created_at=lt.2026-12-21T00%3A00%3A00-03%3A00",
    ]);
  });

  it("groups rows by date and column, counting and summing", async () => {
    calls.length = 0;
    answers.next.push(openapi, [
      { created_at: "2026-12-20T12:00:00+00:00", origem: "lp", valor: 10 },
      { created_at: "2026-12-20T13:00:00+00:00", origem: "lp", valor: 5.5 },
      { created_at: "2026-12-21T02:00:00+00:00", origem: "ig", valor: null },
    ]);
    const rows = await s.fetchSupabaseRows(
      undefined,
      "teatcymxtyawymtpvsld.supabase.co/leads",
      ["date", "origem", "rows", "sum_valor"],
      { from: "2026-12-20", to: "2026-12-20" },
    );
    expect(rows).toEqual([
      { date: "2026-12-20", origem: "lp", rows: 2, sum_valor: 15.5 },
      { date: "2026-12-20", origem: "ig", rows: 1, sum_valor: 0 },
    ]);
    expect(calls[1]).toContain(
      "/rest/v1/leads?select=created_at,origem,valor&created_at=gte.",
    );
  });
});
