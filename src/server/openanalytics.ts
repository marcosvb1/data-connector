// OpenAnalytics for the other apps. Apps on *.apps.<zone> can't reach one
// another over HTTP (a Worker's request to a route of its own zone goes to
// the origin), so the Data Connector is the one app with a domain of its own:
// the Form Builder and Open Links call it, and it reads OpenAnalytics through
// the Gateway's /mcp with a personal access token (GATEWAY_TOKEN, read-only,
// bound to the analytics app). The answers keep OpenAnalytics' /api/read
// shape, so a caller only swaps the address and the key.
import { gatewayUrl } from "@every-app/sdk/server";

export interface OaEnv {
  GATEWAY_URL?: string;
  GATEWAY_TOKEN?: string;
  READ_API_KEY?: string;
}

export class OaProxyError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Constant-time comparison of the caller's key with READ_API_KEY. */
export async function keyMatches(given: string | null, expected: string | undefined): Promise<boolean> {
  if (!given || !expected) return false;
  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** The JSON-RPC result of one MCP answer, plain JSON or an event stream. */
export function rpcResult(body: string): { result?: unknown; error?: { message?: string } } {
  const text = body.trim();
  if (text.startsWith("{")) return JSON.parse(text);
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const message = JSON.parse(line.slice(5).trim()) as { result?: unknown; error?: { message?: string } };
    if ("result" in message || "error" in message) return message;
  }
  throw new Error("No answer in the stream");
}

let nextId = 1;

/** Calls one OpenAnalytics tool through the Gateway's connector. */
export async function callTool(env: OaEnv, name: string, args: Record<string, unknown>): Promise<unknown> {
  const token = env.GATEWAY_TOKEN?.trim();
  if (!token) throw new OaProxyError("The Data Connector has no GATEWAY_TOKEN to read OpenAnalytics.", 503);
  const response = await fetch(gatewayUrl(env, "/mcp"), {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "x-everyapp-tools": "compact",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method: "tools/call",
      params: { name: "everyapp_call_read", arguments: { name, arguments: args } },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401 || response.status === 403)
    throw new OaProxyError("The Gateway refused GATEWAY_TOKEN (expired, revoked or not bound to analytics).", 502);
  if (!response.ok) throw new OaProxyError(`The Gateway answered ${response.status}.`, 502);
  const answer = rpcResult(await response.text());
  if (answer.error) throw new OaProxyError(answer.error.message ?? "The Gateway refused the call.", 502);
  const result = answer.result as { isError?: boolean; content?: { type: string; text?: string }[]; structuredContent?: unknown };
  const text = result.content?.find((part) => part.type === "text")?.text ?? "";
  if (result.isError) throw new OaProxyError(text || "OpenAnalytics refused the call.", 400);
  if (result.structuredContent !== undefined) return result.structuredContent;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// /api/read report names that the site report tool spells differently.
const REPORT_NAMES: Record<string, string> = { "overview-geo-country": "countries" };
const REPORT = /^[a-z][a-z0-9-]{1,40}$/;
const OWN_PARAMS = new Set(["siteId", "from", "to", "timeZone", "filter", "limit", "interval", "includeDetail"]);

const isoOf = (value: string | null) => {
  if (!value) return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
};

/** The arguments of analytics_get_site_report for an /api/read query. */
export function reportArgs(report: string, search: URLSearchParams): Record<string, unknown> {
  const siteId = search.get("siteId");
  if (!siteId || !/^[A-Za-z0-9_-]{1,80}$/.test(siteId)) throw new OaProxyError("siteId is required.", 400);
  if (!REPORT.test(report)) throw new OaProxyError("Unknown report.", 400);
  const args: Record<string, unknown> = { site_id: siteId, report: REPORT_NAMES[report] ?? report };
  const from = isoOf(search.get("from"));
  const to = isoOf(search.get("to"));
  if (from) args.from = from;
  else args.period = "7d";
  if (to) args.to = to;
  const timeZone = search.get("timeZone");
  if (timeZone) args.time_zone = timeZone;
  const filter = search.get("filter");
  if (filter) args.filter = filter.slice(0, 4000);
  const limit = Number(search.get("limit"));
  if (Number.isInteger(limit) && limit >= 1 && limit <= 100) args.limit = limit;
  const interval = search.get("interval");
  if (interval && ["hour", "day", "week", "month"].includes(interval)) args.interval = interval;
  const params: Record<string, string> = {};
  for (const [key, value] of search) if (!OWN_PARAMS.has(key) && /^[A-Za-z]{1,30}$/.test(key)) params[key] = value.slice(0, 500);
  if (Object.keys(params).length) args.params = params;
  return args;
}

const dataOf = (answer: unknown) => (answer as { data?: unknown } | null)?.data ?? null;

/** One /api/read answer: `sites`, or a report (overview with includeDetail adds the daily trend). */
export async function readReport(env: OaEnv, report: string, search: URLSearchParams) {
  if (report === "sites") {
    const answer = (await callTool(env, "analytics_list_sites", {})) as { sites?: Record<string, unknown>[] };
    return {
      ok: true,
      data: (answer.sites ?? []).map((site) => ({ id: site.id, name: site.name, domain: site.domain })),
    };
  }
  const args = reportArgs(report, search);
  const wantsDetail = report === "overview" && search.get("includeDetail") === "true";
  const [main, trend] = await Promise.all([
    callTool(env, "analytics_get_site_report", args),
    wantsDetail
      ? callTool(env, "analytics_get_site_report", { ...args, report: "trend", interval: args.interval ?? "day" })
      : Promise.resolve(null),
  ]);
  return { ok: true, data: dataOf(main), ...(wantsDetail ? { detail: { data: dataOf(trend) ?? [] } } : {}) };
}
