// The sources the app reads and each one's fields. Field keys are what
// people choose in the query builder and send to the data API.

export const SOURCE_KEYS = ["ga4", "gsc", "stripe", "shopify", "supabase", "kommo", "forms"] as const;
export type SourceKey = (typeof SOURCE_KEYS)[number];

export interface FieldDef {
  key: string;
  kind: "dimension" | "metric";
  /** The provider's own name for it, where it has one. */
  upstream?: string;
}

/** Fields every source has: the account each row came from, and the source. */
export const COMMON_FIELDS: FieldDef[] = [
  { key: "date", kind: "dimension" },
  { key: "source", kind: "dimension" },
  { key: "account_id", kind: "dimension" },
  { key: "account_name", kind: "dimension" },
];

export const SOURCES: Record<
  SourceKey,
  {
    name: string;
    /**
     * "local": rows this app keeps itself, with no provider to set up.
     * "kommo": one of the Kommo providers (KOMMO_PROVIDERS), one per account.
     */
    provider: "google-data" | "stripe" | "shopify" | "supabase" | "kommo" | "local";
    accountNoun: string;
    fields: FieldDef[];
  }
> = {
  ga4: {
    name: "Google Analytics 4",
    provider: "google-data",
    accountNoun: "property",
    fields: [
      { key: "campaign", kind: "dimension", upstream: "sessionCampaignName" },
      { key: "channel", kind: "dimension", upstream: "sessionDefaultChannelGroup" },
      { key: "country", kind: "dimension", upstream: "country" },
      { key: "page", kind: "dimension", upstream: "pagePath" },
      { key: "sessions", kind: "metric", upstream: "sessions" },
      { key: "users", kind: "metric", upstream: "totalUsers" },
      { key: "pageviews", kind: "metric", upstream: "screenPageViews" },
      { key: "conversions", kind: "metric", upstream: "keyEvents" },
    ],
  },
  gsc: {
    name: "Google Search Console",
    provider: "google-data",
    accountNoun: "site",
    fields: [
      { key: "query", kind: "dimension", upstream: "query" },
      { key: "page", kind: "dimension", upstream: "page" },
      { key: "country", kind: "dimension", upstream: "country" },
      { key: "device", kind: "dimension", upstream: "device" },
      { key: "clicks", kind: "metric" },
      { key: "impressions", kind: "metric" },
      { key: "ctr", kind: "metric" },
      { key: "position", kind: "metric" },
    ],
  },
  stripe: {
    name: "Stripe",
    provider: "stripe",
    accountNoun: "account",
    fields: [
      { key: "currency", kind: "dimension" },
      { key: "charges", kind: "metric" },
      { key: "revenue", kind: "metric" },
      { key: "refunded", kind: "metric" },
    ],
  },
  shopify: {
    name: "Shopify",
    provider: "shopify",
    accountNoun: "store",
    fields: [
      { key: "country", kind: "dimension" },
      { key: "product", kind: "dimension" },
      { key: "orders", kind: "metric" },
      { key: "revenue", kind: "metric" },
      { key: "units", kind: "metric" },
    ],
  },
  // One account per table. Its columns are fields too: fieldsFor() in
  // src/server/data.ts adds them for the tables a member added.
  supabase: {
    name: "Supabase",
    provider: "supabase",
    accountNoun: "table",
    fields: [{ key: "rows", kind: "metric" }],
  },
  // Leads by the day they were created (src/server/kommo.ts).
  kommo: {
    name: "Kommo",
    provider: "kommo",
    accountNoun: "account",
    fields: [
      { key: "pipeline", kind: "dimension" },
      { key: "stage", kind: "dimension" },
      { key: "responsible", kind: "dimension" },
      { key: "tag", kind: "dimension" },
      { key: "utm_source", kind: "dimension" },
      { key: "utm_medium", kind: "dimension" },
      { key: "utm_campaign", kind: "dimension" },
      { key: "utm_content", kind: "dimension" },
      { key: "utm_term", kind: "dimension" },
      { key: "leads", kind: "metric" },
      { key: "won", kind: "metric" },
      { key: "lost", kind: "metric" },
      { key: "value", kind: "metric" },
      { key: "won_value", kind: "metric" },
    ],
  },
  // Sent by the Form Builder app (src/server/forms.ts): one row per response.
  forms: {
    name: "Formulários",
    provider: "local",
    accountNoun: "form",
    fields: [
      { key: "response_id", kind: "dimension" },
      { key: "submitted_at", kind: "dimension" },
      { key: "email", kind: "dimension" },
      { key: "name", kind: "dimension" },
      { key: "ending", kind: "dimension" },
      { key: "answers", kind: "dimension" },
      { key: "responses", kind: "metric" },
      { key: "score", kind: "metric" },
    ],
  },
};

export function isSourceKey(value: string): value is SourceKey {
  return (SOURCE_KEYS as readonly string[]).includes(value);
}

/** A source's fields, or every field any source has for "all". */
export function fieldsOf(source: SourceKey | "all"): FieldDef[] {
  const own =
    source === "all"
      ? SOURCE_KEYS.flatMap((key) => SOURCES[key].fields)
      : SOURCES[source].fields;
  const seen = new Map<string, FieldDef>();
  for (const field of [...COMMON_FIELDS, ...own]) {
    if (!seen.has(field.key)) seen.set(field.key, field);
  }
  return [...seen.values()];
}

export const DATE_PRESETS = {
  today: "Today",
  yesterday: "Yesterday",
  last_7d: "Last 7 days",
  last_30d: "Last 30 days",
  last_90d: "Last 90 days",
  this_month: "This month",
  last_month: "Last month",
} as const;
export type DatePreset = keyof typeof DATE_PRESETS;

export function isDatePreset(value: string): value is DatePreset {
  return value in DATE_PRESETS;
}

const day = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number) =>
  new Date(date.getTime() + days * 86_400_000);

/** The dates (UTC, inclusive) a preset covers on `now`. "Last N days" ends yesterday. */
export function presetRange(
  preset: DatePreset,
  now = new Date(),
): { from: string; to: string } {
  const today = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const yesterday = addDays(today, -1);
  switch (preset) {
    case "today":
      return { from: day(today), to: day(today) };
    case "yesterday":
      return { from: day(yesterday), to: day(yesterday) };
    case "last_7d":
      return { from: day(addDays(today, -7)), to: day(yesterday) };
    case "last_30d":
      return { from: day(addDays(today, -30)), to: day(yesterday) };
    case "last_90d":
      return { from: day(addDays(today, -90)), to: day(yesterday) };
    case "this_month":
      return {
        from: day(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))),
        to: day(today),
      };
    case "last_month":
      return {
        from: day(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1))),
        to: day(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0))),
      };
  }
}

/** Every date from `from` to `to`, inclusive. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (
    let date = new Date(`${from}T00:00:00Z`);
    day(date) <= to;
    date = addDays(date, 1)
  ) {
    out.push(day(date));
  }
  return out;
}
