// Each source's two reads: the accounts a member can add, and rows for a
// date range, shaped as { fieldKey: value }.
import { SOURCES, datesBetween, type SourceKey } from "@/server/catalog";
import { SourceError, callProvider, type Who } from "@/server/gateway";
import { fetchKommoRows, findKommoAccount } from "@/server/kommo";
import { fetchSupabaseRows, listSupabaseTables } from "@/server/supabase";

export type Value = string | number | null;
export type Row = Record<string, Value>;
export interface AvailableAccount {
  externalId: string;
  name: string;
}
export interface Range {
  from: string;
  to: string;
}

const SHOPIFY_API = "2025-01";
const MAX_PAGES = 20;

export async function listAvailable(
  source: SourceKey,
  who: Who,
  /** The address a member typed: a Shopify store, a Supabase project, a Kommo account. */
  host?: string,
): Promise<AvailableAccount[]> {
  switch (source) {
    case "supabase":
      return listSupabaseTables(host ?? "", who);
    case "kommo":
      return findKommoAccount(host ?? "", who);
    case "ga4": {
      const out: AvailableAccount[] = [];
      let pageToken = "";
      for (let page = 0; page < MAX_PAGES; page++) {
        const body = await callProvider<{
          accountSummaries?: {
            propertySummaries?: { property: string; displayName: string }[];
          }[];
          nextPageToken?: string;
        }>(
          "google-data",
          who,
          `https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
        );
        for (const summary of body.accountSummaries ?? []) {
          for (const property of summary.propertySummaries ?? []) {
            out.push({
              externalId: property.property.replace(/^properties\//, ""),
              name: property.displayName,
            });
          }
        }
        if (!body.nextPageToken) break;
        pageToken = body.nextPageToken;
      }
      return out;
    }
    case "gsc": {
      const body = await callProvider<{ siteEntry?: { siteUrl: string }[] }>(
        "google-data",
        who,
        "https://www.googleapis.com/webmasters/v3/sites",
      );
      return (body.siteEntry ?? []).map((site) => ({
        externalId: site.siteUrl,
        name: site.siteUrl,
      }));
    }
    case "stripe": {
      const body = await callProvider<{
        id: string;
        settings?: { dashboard?: { display_name?: string } };
        business_profile?: { name?: string };
      }>("stripe", who, "https://api.stripe.com/v1/account");
      return [
        {
          externalId: body.id,
          name:
            body.settings?.dashboard?.display_name ??
            body.business_profile?.name ??
            body.id,
        },
      ];
    }
    case "forms":
      // Kept by this app (src/server/forms.ts), not read from a provider.
      throw new Error("Forms are read from src/server/forms.ts");
    case "shopify": {
      const shop = normalizeShopifyHost(host ?? "");
      if (!shop) throw new SourceError("Enter the store's myshopify.com address.");
      const body = await shopifyQuery<{ shop: { name: string; myshopifyDomain: string } }>(
        shop,
        who,
        "{ shop { id name myshopifyDomain } }",
        {},
      );
      return [{ externalId: body.shop.myshopifyDomain || shop, name: body.shop.name }];
    }
  }
}

export function normalizeShopifyHost(value: string): string | null {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  return /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(host) ? host : null;
}

/** Rows for one account, with the source's own dimensions and metrics among `fields`. */
export async function fetchRows(
  source: SourceKey,
  who: Who,
  externalId: string,
  fields: string[],
  range: Range,
): Promise<Row[]> {
  const own = SOURCES[source].fields;
  const dims = own.filter((f) => f.kind === "dimension" && fields.includes(f.key));
  const metrics = own.filter((f) => f.kind === "metric" && fields.includes(f.key));
  const withDate = fields.includes("date");

  switch (source) {
    case "supabase":
      return fetchSupabaseRows(who, externalId, fields, range);
    case "kommo":
      return fetchKommoRows(
        who,
        externalId,
        fields,
        dims.map((f) => f.key),
        metrics.map((f) => f.key),
        range,
      );
    case "ga4": {
      const dimensions = [
        ...(withDate ? [{ name: "date" }] : []),
        ...dims.map((f) => ({ name: f.upstream! })),
      ];
      const out: Row[] = [];
      for (let page = 0, offset = 0; page < MAX_PAGES; page++) {
        const body = await callProvider<{
          rows?: { dimensionValues: { value: string }[]; metricValues?: { value: string }[] }[];
          rowCount?: number;
        }>(
          "google-data",
          who,
          `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(externalId)}:runReport`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              dateRanges: [{ startDate: range.from, endDate: range.to }],
              dimensions,
              metrics: metrics.map((f) => ({ name: f.upstream! })),
              limit: 10000,
              offset,
              ...(withDate ? { orderBys: [{ dimension: { dimensionName: "date" } }] } : {}),
            }),
          },
        );
        for (const row of body.rows ?? []) {
          const out1: Row = {};
          let i = 0;
          if (withDate) {
            const raw = row.dimensionValues[i++]!.value;
            out1.date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
          }
          for (const f of dims) out1[f.key] = row.dimensionValues[i++]!.value;
          metrics.forEach((f, m) => {
            out1[f.key] = Number(row.metricValues?.[m]?.value ?? 0);
          });
          out.push(out1);
        }
        offset += body.rows?.length ?? 0;
        if (!body.rows?.length || offset >= (body.rowCount ?? 0)) break;
      }
      return out;
    }
    case "gsc": {
      const dimensions = [...(withDate ? ["date"] : []), ...dims.map((f) => f.upstream!)];
      const out: Row[] = [];
      for (let page = 0, startRow = 0; page < MAX_PAGES; page++) {
        const body = await callProvider<{
          rows?: { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }[];
        }>(
          "google-data",
          who,
          `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(externalId)}/searchAnalytics/query`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              startDate: range.from,
              endDate: range.to,
              dimensions,
              rowLimit: 25000,
              startRow,
            }),
          },
        );
        for (const row of body.rows ?? []) {
          const out1: Row = {};
          dimensions.forEach((name, i) => {
            const key = name === "date" ? "date" : dims.find((f) => f.upstream === name)!.key;
            out1[key] = row.keys?.[i] ?? null;
          });
          for (const f of metrics) out1[f.key] = Number(row[f.key as "clicks"] ?? 0);
          out.push(out1);
        }
        startRow += body.rows?.length ?? 0;
        if ((body.rows?.length ?? 0) < 25000) break;
      }
      return out;
    }
    case "stripe": {
      const gte = Math.floor(Date.parse(`${range.from}T00:00:00Z`) / 1000);
      const lte = Math.floor(Date.parse(`${range.to}T23:59:59Z`) / 1000);
      const groups = new Map<string, Row>();
      let after = "";
      for (let page = 0; page < MAX_PAGES; page++) {
        const body = await callProvider<{
          data: { id: string; amount: number; amount_refunded: number; currency: string; created: number; status: string }[];
          has_more: boolean;
        }>(
          "stripe",
          who,
          `https://api.stripe.com/v1/charges?limit=100&created[gte]=${gte}&created[lte]=${lte}${after ? `&starting_after=${after}` : ""}`,
        );
        for (const charge of body.data) {
          if (charge.status !== "succeeded") continue;
          const keys: Row = {};
          if (withDate) keys.date = new Date(charge.created * 1000).toISOString().slice(0, 10);
          if (fields.includes("currency")) keys.currency = charge.currency.toUpperCase();
          const row = group(groups, keys, metrics.map((f) => f.key));
          add(row, "charges", 1);
          add(row, "revenue", (charge.amount - charge.amount_refunded) / 100);
          add(row, "refunded", charge.amount_refunded / 100);
        }
        if (!body.has_more || body.data.length === 0) break;
        after = body.data[body.data.length - 1]!.id;
      }
      return finish(groups, withDate, range);
    }
    case "forms":
      // Kept by this app (src/server/forms.ts), not read from a provider.
      throw new Error("Forms are read from src/server/forms.ts");
    case "shopify": {
      const groups = new Map<string, Row>();
      let after: string | null = null;
      const byProduct = fields.includes("product");
      for (let page = 0; page < MAX_PAGES; page++) {
        const body: ShopifyOrders = await shopifyQuery<ShopifyOrders>(
          externalId,
          who,
          `query Orders($query: String!, $after: String) { orders(first: 250, after: $after, query: $query) { pageInfo { hasNextPage endCursor } nodes { id createdAt totalPriceSet { shopMoney { amount } } shippingAddress { countryCodeV2 } lineItems(first: 100) { nodes { title quantity originalTotalSet { shopMoney { amount } } } } } } }`,
          { query: `created_at:>=${range.from}T00:00:00Z created_at:<=${range.to}T23:59:59Z`, after },
        );
        for (const order of body.orders.nodes) {
          const base: Row = {};
          if (withDate) base.date = order.createdAt.slice(0, 10);
          if (fields.includes("country")) base.country = order.shippingAddress?.countryCodeV2 ?? null;
          const metricKeys = metrics.map((f) => f.key);
          if (byProduct) {
            for (const item of order.lineItems.nodes) {
              const row = group(groups, { ...base, product: item.title }, metricKeys);
              add(row, "orders", 1);
              add(row, "revenue", Number(item.originalTotalSet.shopMoney.amount));
              add(row, "units", item.quantity);
            }
          } else {
            const row = group(groups, base, metricKeys);
            add(row, "orders", 1);
            add(row, "revenue", Number(order.totalPriceSet.shopMoney.amount));
            add(row, "units", order.lineItems.nodes.reduce((sum, item) => sum + item.quantity, 0));
          }
        }
        if (!body.orders.pageInfo.hasNextPage) break;
        after = body.orders.pageInfo.endCursor;
      }
      return finish(groups, withDate, range);
    }
  }
}

interface ShopifyOrders {
  orders: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: {
      createdAt: string;
      totalPriceSet: { shopMoney: { amount: string } };
      shippingAddress: { countryCodeV2: string | null } | null;
      lineItems: {
        nodes: { title: string; quantity: number; originalTotalSet: { shopMoney: { amount: string } } }[];
      };
    }[];
  };
}

async function shopifyQuery<T>(
  host: string,
  who: Who,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const body = await callProvider<{ data?: T; errors?: { message: string }[] }>(
    "shopify",
    who,
    `https://${host}/admin/api/${SHOPIFY_API}/graphql.json`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
    },
  );
  if (!body.data) {
    throw new SourceError(`Shopify: ${body.errors?.map((e) => e.message).join("; ") ?? "no data"}`);
  }
  return body.data;
}

function group(groups: Map<string, Row>, keys: Row, metricKeys: string[]): Row {
  const id = JSON.stringify(keys);
  let row = groups.get(id);
  if (!row) {
    row = { ...keys };
    for (const key of metricKeys) row[key] = 0;
    groups.set(id, row);
  }
  return row;
}

function add(row: Row, key: string, value: number) {
  if (key in row) row[key] = Math.round(((row[key] as number) + value) * 100) / 100;
}

function finish(groups: Map<string, Row>, withDate: boolean, range: Range): Row[] {
  const rows = [...groups.values()];
  if (withDate) {
    rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    // Keep the range's dates inside it.
    const dates = new Set(datesBetween(range.from, range.to));
    return rows.filter((row) => dates.has(String(row.date)));
  }
  return rows;
}
