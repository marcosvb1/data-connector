// A local stand-in for the Gateway's capability proxy, used only by the
// checks: it answers the provider calls the app makes with small, fixed
// datasets and records each upstream call and each spreadsheet write.
const SOURCE = String.raw`
const calls = [];
const sheets = {};
const days = (from, to) => {
  const out = [];
  for (let d = new Date(from + "T00:00:00Z"); d <= new Date(to + "T00:00:00Z"); d = new Date(d.getTime() + 86400000)) out.push(d.toISOString().slice(0, 10));
  return out;
};
const seed = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7);
const VALUES = {
  sessionCampaignName: ["spring_sale", "newsletter"],
  country: ["United States", "Germany"],
  pagePath: ["/", "/pricing"],
  sessionDefaultChannelGroup: ["Organic Search", "Email"],
  query: ["trail running shoes", "waterproof jacket"],
  page: ["https://northwind.example/", "https://northwind.example/shop"],
  device: ["DESKTOP", "MOBILE"],
};
function combos(dims, date) {
  let rows = [[]];
  for (const d of dims) {
    const vals = d === "date" ? [date] : VALUES[d] ?? ["x"];
    rows = rows.flatMap((r) => vals.map((v) => [...r, v]));
  }
  return rows;
}
const json = (body, status = 200) => Response.json(body, { status });
const STATUS = {
  "google-data": { requested: true, configured: true, ready: true, scopes: ["analytics.readonly", "webmasters.readonly", "spreadsheets", "drive.metadata.readonly"], connectPath: "/connect/google-data", connection: { ready: true, label: "owner@example.test", missingScopes: [] } },
  stripe: { requested: true, configured: true, ready: true },
  shopify: { requested: true, configured: true, ready: true },
};
export default { async fetch(request) {
  const url = new URL(request.url);
  if (url.pathname === "/__calls") return json(calls);
  if (url.pathname === "/__sheets") return json(sheets);
  const m = url.pathname.match(/^\/api\/integrations\/([^/]+)(\/.*)?$/);
  if (!m) return json({ code: "not_found" }, 404);
  const [, provider, rest] = m;
  if (!rest) return STATUS[provider] ? json(STATUS[provider]) : json({ requested: false, configured: false, ready: false });
  const host = rest.split("/")[1];
  const path = rest.slice(host.length + 1);
  const body = request.method === "GET" ? null : await request.text();
  calls.push({ provider, host, path, search: url.search, method: request.method });
  const input = body ? JSON.parse(body) : {};

  if (host === "analyticsadmin.googleapis.com") return json({ accountSummaries: [{ account: "accounts/1", displayName: "Northwind", propertySummaries: [{ property: "properties/123456", displayName: "Northwind Store" }, { property: "properties/654321", displayName: "Northwind Blog" }] }] });
  if (host === "analyticsdata.googleapis.com") {
    const { startDate, endDate } = input.dateRanges[0];
    const dims = (input.dimensions ?? []).map((d) => d.name), mets = (input.metrics ?? []).map((d) => d.name);
    const rows = days(startDate, endDate).flatMap((date) => combos(dims, date.replaceAll("-", "")).map((values) => ({
      dimensionValues: values.map((value) => ({ value })),
      metricValues: mets.map((name) => ({ value: String((seed(date + values.join() + name) % 400) + 20) })),
    })));
    return json({ dimensionHeaders: dims.map((name) => ({ name })), metricHeaders: mets.map((name) => ({ name })), rows, rowCount: rows.length });
  }
  if (host === "www.googleapis.com" && path === "/webmasters/v3/sites") return json({ siteEntry: [{ siteUrl: "https://northwind.example/", permissionLevel: "siteOwner" }] });
  if (host === "www.googleapis.com" && path.includes("/searchAnalytics/query")) {
    const dims = input.dimensions ?? [];
    const rows = days(input.startDate, input.endDate).flatMap((date) => combos(dims, date).map((keys) => {
      const s = seed(date + keys.join());
      return { keys, clicks: s % 90 + 5, impressions: s * 7 + 300, ctr: 0.031, position: 4.2 };
    }));
    return json({ rows });
  }
  if (host === "www.googleapis.com" && path.startsWith("/drive/v3/files")) return json({ files: [{ id: "sheet-northwind-weekly", name: "Northwind weekly report" }, { id: "sheet-budget", name: "Budget 2026" }] });
  if (host === "api.stripe.com" && path === "/v1/account") return json({ id: "acct_1NorthwindPay", settings: { dashboard: { display_name: "Northwind Payments" } } });
  if (host === "api.stripe.com" && path === "/v1/charges") {
    const gte = Number(url.searchParams.get("created[gte]")), lte = Number(url.searchParams.get("created[lte]"));
    const data = [];
    for (let t = gte + 3600; t <= lte; t += 43200) data.push({ id: "ch_" + t, object: "charge", amount: 2500 + (t % 7) * 100, amount_refunded: 0, currency: "usd", created: t, status: "succeeded", paid: true });
    return json({ object: "list", data, has_more: false });
  }
  if (path.endsWith("/graphql.json")) {
    if (input.query.includes("shop {")) return json({ data: { shop: { id: "gid://shopify/Shop/77", name: "Northwind Goods", myshopifyDomain: host } } });
    const q = input.variables?.query ?? "";
    const from = /created_at:>=(\S+)/.exec(q)?.[1]?.slice(0, 10), to = /created_at:<=(\S+)/.exec(q)?.[1]?.slice(0, 10);
    const nodes = days(from, to).map((date, i) => ({ id: "gid://shopify/Order/" + i, createdAt: date + "T10:00:00Z", totalPriceSet: { shopMoney: { amount: String(40 + i) } }, shippingAddress: { countryCodeV2: i % 2 ? "DE" : "US" }, lineItems: { nodes: [{ title: "Trail shoe", quantity: 1, originalTotalSet: { shopMoney: { amount: String(40 + i) } } }] } }));
    return json({ data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } });
  }
  if (host === "sheets.googleapis.com") {
    const sm = path.match(/^\/v4\/spreadsheets\/([^/:]+)(.*)$/);
    const id = decodeURIComponent(sm[1]), tail = sm[2];
    sheets[id] ??= { Sheet1: [] };
    if (tail === "" && request.method === "GET") return json({ spreadsheetId: id, properties: { title: id }, sheets: Object.keys(sheets[id]).map((title) => ({ properties: { title } })) });
    if (tail === ":batchUpdate") { for (const r of input.requests) if (r.addSheet) sheets[id][r.addSheet.properties.title] = []; return json({}); }
    const vm = tail.match(/^\/values\/([^:]+)(:clear)?$/);
    const tab = decodeURIComponent(vm[1]).split("!")[0].replace(/^'|'$/g, "").replaceAll("''", "'");
    if (vm[2]) { sheets[id][tab] = []; return json({}); }
    sheets[id][tab] = input.values;
    return json({ updatedRows: input.values.length });
  }
  return json({ error: "unexpected " + host + path }, 404);
} };
`;

export const fakeGateway = {
  bindings: { EVERY_APP_GATEWAY: { type: "worker", worker: "fake-gateway" } },
  workers: [{ config: { name: "fake-gateway", compatibilityDate: "2025-01-01", manifest: { mainModule: "fake.mjs", modules: { "fake.mjs": { type: "esm", contents: SOURCE } } } } }],
};

/** What the app asked the providers for, and what it wrote to spreadsheets. */
export async function fakeState(runtime, what) {
  const worker = await runtime.mf.getWorker("fake-gateway");
  return (await worker.fetch(`http://fake/__${what}`)).json();
}
