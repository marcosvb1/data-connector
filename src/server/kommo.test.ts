import { describe, expect, it, vi } from "vitest";

const answers = vi.hoisted(() => ({
  next: [] as unknown[],
  urls: [] as string[],
}));
vi.mock("@/server/gateway", () => ({
  KOMMO_PROVIDERS: ["kommo-passei", "kommo-imei"],
  SourceError: class SourceError extends Error {},
  providerState: async () => "ready",
  callProvider: async (_provider: string, _who: unknown, url: string) => {
    answers.urls.push(url);
    return answers.next.shift();
  },
}));

const k = await import("./kommo");

describe("kommo source", () => {
  it("reads an account address in any form", () => {
    expect(k.normalizeKommoHost("passei")).toBe("passei.kommo.com");
    expect(k.normalizeKommoHost("https://passei.kommo.com/leads/")).toBe(
      "passei.kommo.com",
    );
    expect(k.normalizeKommoHost("evil.example.com")).toBeNull();
  });

  it("counts days in Brasília", () => {
    // 2026-12-21 01:00 UTC is still the 20th in Brasília.
    expect(k.kommoDay(Date.parse("2026-12-21T01:00:00Z") / 1000)).toBe(
      "2026-12-20",
    );
    const { from, to } = k.kommoRange({ from: "2026-12-20", to: "2026-12-20" });
    expect(new Date(from * 1000).toISOString()).toBe(
      "2026-12-20T03:00:00.000Z",
    );
    expect(new Date(to * 1000).toISOString()).toBe("2026-12-21T02:59:59.000Z");
  });

  it("groups leads by pipeline, stage and tag, with won and value", async () => {
    answers.urls.length = 0;
    const created = Date.parse("2026-12-20T15:00:00Z") / 1000;
    answers.next.push(
      {
        _embedded: {
          pipelines: [
            {
              id: 1,
              name: "Vendas",
              _embedded: {
                statuses: [
                  { id: 10, name: "Novo" },
                  { id: 142, name: "Ganho" },
                ],
              },
            },
          ],
        },
      },
      { _embedded: { users: [{ id: 7, name: "Ana" }] } },
      {
        _embedded: {
          leads: [
            {
              id: 1,
              price: 100,
              status_id: 142,
              pipeline_id: 1,
              responsible_user_id: 7,
              created_at: created,
              _embedded: { tags: [{ name: "lp" }, { name: "ig" }] },
            },
            {
              id: 2,
              price: 50,
              status_id: 10,
              pipeline_id: 1,
              responsible_user_id: 7,
              created_at: created,
              custom_fields_values: [
                { field_code: "UTM_SOURCE", values: [{ value: "google" }] },
              ],
              _embedded: { tags: [{ name: "lp" }] },
            },
          ],
        },
      },
    );
    const rows = await k.fetchKommoRows(
      undefined,
      "kommo-passei|passei.kommo.com",
      ["date", "stage", "tag", "leads", "won", "won_value"],
      ["stage", "tag"],
      ["leads", "won", "won_value"],
      { from: "2026-12-20", to: "2026-12-20" },
    );
    expect(rows).toEqual([
      {
        date: "2026-12-20",
        stage: "Ganho",
        tag: "lp",
        leads: 1,
        won: 1,
        won_value: 100,
      },
      {
        date: "2026-12-20",
        stage: "Ganho",
        tag: "ig",
        leads: 1,
        won: 1,
        won_value: 100,
      },
      {
        date: "2026-12-20",
        stage: "Novo",
        tag: "lp",
        leads: 1,
        won: 0,
        won_value: 0,
      },
    ]);
    expect(answers.urls[2]).toContain(
      "https://passei.kommo.com/api/v4/leads?with=tags&limit=250&page=1",
    );
  });

  it("reads UTMs from the tracking fields", () => {
    const names = { pipelines: new Map(), stages: new Map(), users: new Map() };
    const lead = {
      id: 1,
      price: 0,
      status_id: 1,
      pipeline_id: 1,
      responsible_user_id: 1,
      created_at: 0,
      custom_fields_values: [
        { field_code: "UTM_CAMPAIGN", values: [{ value: "natal" }] },
      ],
    };
    expect(
      k.leadKeys(lead, ["utm_campaign", "utm_source"], names, false),
    ).toEqual([{ utm_campaign: "natal", utm_source: null }]);
  });

  it("finds the account through the provider that holds its token", async () => {
    answers.next.push({ id: 1, name: "Passei Cursos" });
    expect(await k.findKommoAccount("passei", undefined)).toEqual([
      { externalId: "kommo-passei|passei.kommo.com", name: "Passei Cursos" },
    ]);
  });
});
