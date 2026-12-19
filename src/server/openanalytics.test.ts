import { afterEach, describe, expect, it, vi } from "vitest";
import { keyMatches, readReport, reportArgs, rpcResult } from "./openanalytics";

const ENV = { GATEWAY_URL: "https://gw.example.com", GATEWAY_TOKEN: "epat_x", READ_API_KEY: "k" };

function mcpAnswer(payload: unknown, stream = false) {
  const message = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } };
  return new Response(stream ? `event: message\ndata: ${JSON.stringify(message)}\n\n` : JSON.stringify(message));
}

afterEach(() => vi.unstubAllGlobals());

describe("OpenAnalytics through the Gateway", () => {
  it("checks the caller's key", async () => {
    expect(await keyMatches("k", "k")).toBe(true);
    expect(await keyMatches("x", "k")).toBe(false);
    expect(await keyMatches(null, "k")).toBe(false);
    expect(await keyMatches("k", undefined)).toBe(false);
  });

  it("maps an /api/read query to the site report tool", () => {
    const search = new URLSearchParams({
      siteId: "s-1",
      from: String(Date.UTC(2026, 11, 1)),
      to: String(Date.UTC(2026, 11, 8)),
      timeZone: "America/Sao_Paulo",
      filter: 'property("lc_link") eq "abc"',
      limit: "5",
      eventName: "form_submit",
    });
    expect(reportArgs("overview-geo-country", search)).toEqual({
      site_id: "s-1",
      report: "countries",
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-08T00:00:00.000Z",
      time_zone: "America/Sao_Paulo",
      filter: 'property("lc_link") eq "abc"',
      limit: 5,
      params: { eventName: "form_submit" },
    });
    expect(() => reportArgs("overview", new URLSearchParams())).toThrow("siteId");
  });

  it("reads sites and an overview with its daily detail, plain or streamed", async () => {
    const calls: { url: string; body: { params: { arguments: { name: string; arguments: { report?: string } } } } }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        calls.push({ url, body });
        expect(new Headers(init.headers).get("authorization")).toBe("Bearer epat_x");
        const { name, arguments: args } = body.params.arguments;
        if (name === "analytics_list_sites") return mcpAnswer({ sites: [{ id: "s-1", name: "Marca", domain: "marca.com", teamId: "t" }] });
        if (args.report === "trend") return mcpAnswer({ report: "trend", data: [{ timestampMs: 1, visitors: 2 }] }, true);
        return mcpAnswer({ report: "overview", data: { views: 3, visitors: 2 } });
      }),
    );
    expect(await readReport(ENV, "sites", new URLSearchParams())).toEqual({
      ok: true,
      data: [{ id: "s-1", name: "Marca", domain: "marca.com" }],
    });
    expect(await readReport(ENV, "overview", new URLSearchParams({ siteId: "s-1", includeDetail: "true" }))).toEqual({
      ok: true,
      data: { views: 3, visitors: 2 },
      detail: { data: [{ timestampMs: 1, visitors: 2 }] },
    });
    expect(calls[0]!.url).toBe("https://gw.example.com/mcp");
    expect(calls.map((c) => c.body.params.arguments.name)).toEqual([
      "analytics_list_sites",
      "analytics_get_site_report",
      "analytics_get_site_report",
    ]);
  });

  it("reads a JSON-RPC answer from an event stream", () => {
    expect(rpcResult('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"a":1}}\n\n')).toEqual({ jsonrpc: "2.0", id: 1, result: { a: 1 } });
  });
});
