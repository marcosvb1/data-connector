import { afterEach, describe, expect, it, vi } from "vitest";
import { forwardRead, keyMatches } from "./openanalytics";

const ENV = { GATEWAY_URL: "https://apps.example.com", OPENANALYTICS_READ_KEY: "oa-key", READ_API_KEY: "k" };

afterEach(() => vi.unstubAllGlobals());

describe("OpenAnalytics for the other apps", () => {
  it("checks the caller's key", async () => {
    expect(await keyMatches("k", "k")).toBe(true);
    expect(await keyMatches("x", "k")).toBe(false);
    expect(await keyMatches(null, "k")).toBe(false);
    expect(await keyMatches("k", undefined)).toBe(false);
  });

  it("passes a read on to analytics.<gateway host> with its own key", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true, data: { views: 3 } }));
    vi.stubGlobal("fetch", fetchMock);
    const answer = await forwardRead(ENV, "api/read/overview", "?siteId=s-1&includeDetail=true");
    expect(await answer.json()).toEqual({ ok: true, data: { views: 3 } });
    expect(fetchMock.mock.calls[0]![0]).toBe("https://analytics.apps.example.com/api/read/overview?siteId=s-1&includeDetail=true");
    expect(new Headers(fetchMock.mock.calls[0]![1].headers).get("x-read-key")).toBe("oa-key");
  });

  it("reads only /api/read", async () => {
    vi.stubGlobal("fetch", vi.fn());
    expect((await forwardRead(ENV, "api/admin/x", "")).status).toBe(404);
    expect((await forwardRead(ENV, "api/read/../../x", "")).status).toBe(404);
  });
});
