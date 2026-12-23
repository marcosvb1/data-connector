// The Kommo source: leads by the day they were created (in Brasília), with
// their pipeline, stage, responsible user, tags and UTMs. Each Kommo account
// is its own provider on the Gateway (KOMMO_PROVIDERS), with its own token
// and host; an account id is `<provider>|<host>`.
import {
  KOMMO_PROVIDERS,
  SourceError,
  callProvider,
  providerState,
  type KommoProvider,
  type Who,
} from "@/server/gateway";
import type { AvailableAccount, Range, Row } from "@/server/providers";

const PAGE = 250;
const MAX_PAGES = 80;
/** Kommo's fixed stages for every pipeline. */
const WON = 142;
const LOST = 143;
const BRASILIA_MS = 3 * 3600 * 1000;

export const UTM_FIELDS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

/** "passei", "passei.kommo.com" or an address, as the account's host. */
export function normalizeKommoHost(value: string): string | null {
  let host = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  if (/^[a-z0-9][a-z0-9-]*$/.test(host)) host = `${host}.kommo.com`;
  return /^[a-z0-9][a-z0-9-]*\.(kommo\.com|amocrm\.(ru|com))$/.test(host)
    ? host
    : null;
}

export function splitKommoId(externalId: string): {
  provider: KommoProvider;
  host: string;
} {
  const [provider, host] = externalId.split("|") as [string, string];
  if (!(KOMMO_PROVIDERS as readonly string[]).includes(provider) || !host) {
    throw new SourceError(`Kommo: "${externalId}" isn't a Kommo account id.`);
  }
  return { provider: provider as KommoProvider, host };
}

/**
 * The Kommo account at that address, found through whichever Kommo provider
 * on the Gateway holds its token: the Gateway only sends a provider's token
 * to the host it was set for, so the others refuse it.
 */
export async function findKommoAccount(
  hostInput: string,
  who: Who,
): Promise<AvailableAccount[]> {
  const host = normalizeKommoHost(hostInput);
  if (!host)
    throw new SourceError(
      "Enter the Kommo address, like <subdomain>.kommo.com.",
    );
  let ready = 0;
  for (const provider of KOMMO_PROVIDERS) {
    if ((await providerState(provider, who)) !== "ready") continue;
    ready++;
    try {
      const account = await callProvider<{ id: number; name: string }>(
        provider,
        who,
        `https://${host}/api/v4/account`,
      );
      return [
        { externalId: `${provider}|${host}`, name: account.name || host },
      ];
    } catch (error) {
      if (!(error instanceof SourceError)) throw error;
    }
  }
  throw new SourceError(
    ready === 0
      ? "Kommo isn't set up on the Gateway yet."
      : `None of the Kommo connections on the Gateway is for ${host}.`,
  );
}

interface Lead {
  id: number;
  price: number | null;
  status_id: number;
  pipeline_id: number;
  responsible_user_id: number;
  created_at: number;
  custom_fields_values?:
    | { field_code?: string | null; values?: { value?: unknown }[] }[]
    | null;
  _embedded?: { tags?: { name: string }[] };
}

interface Names {
  pipelines: Map<number, string>;
  stages: Map<number, string>;
  users: Map<number, string>;
}

async function readNames(
  provider: KommoProvider,
  host: string,
  who: Who,
): Promise<Names> {
  const pipelines = await callProvider<{
    _embedded?: {
      pipelines?: {
        id: number;
        name: string;
        _embedded?: { statuses?: { id: number; name: string }[] };
      }[];
    };
  }>(provider, who, `https://${host}/api/v4/leads/pipelines`);
  const names: Names = {
    pipelines: new Map(),
    stages: new Map(),
    users: new Map(),
  };
  for (const pipeline of pipelines._embedded?.pipelines ?? []) {
    names.pipelines.set(pipeline.id, pipeline.name);
    for (const status of pipeline._embedded?.statuses ?? []) {
      // Won and lost share their ids across pipelines.
      names.stages.set(status.id, status.name);
    }
  }
  for (let page = 1; page <= 10; page++) {
    const users = await callProvider<{
      _embedded?: { users?: { id: number; name: string }[] };
      _links?: { next?: unknown };
    }>(provider, who, `https://${host}/api/v4/users?limit=250&page=${page}`);
    for (const user of users._embedded?.users ?? [])
      names.users.set(user.id, user.name);
    if (!users._links?.next) break;
  }
  return names;
}

/** The date (in Brasília) of a Unix time. */
export function kommoDay(unix: number): string {
  return new Date(unix * 1000 - BRASILIA_MS).toISOString().slice(0, 10);
}

/** The Unix times a range of dates (inclusive, in Brasília) covers. */
export function kommoRange(range: Range): { from: number; to: number } {
  return {
    from: (Date.parse(`${range.from}T00:00:00Z`) + BRASILIA_MS) / 1000,
    to: (Date.parse(`${range.to}T23:59:59Z`) + BRASILIA_MS) / 1000,
  };
}

/** A lead's values for the chosen dimensions; tags make one entry per tag. */
export function leadKeys(
  lead: Lead,
  dims: string[],
  names: Names,
  withDate: boolean,
): Row[] {
  const base: Row = {};
  if (withDate) base.date = kommoDay(lead.created_at);
  for (const dim of dims) {
    if (dim === "pipeline")
      base.pipeline =
        names.pipelines.get(lead.pipeline_id) ?? String(lead.pipeline_id);
    else if (dim === "stage")
      base.stage = names.stages.get(lead.status_id) ?? String(lead.status_id);
    else if (dim === "responsible")
      base.responsible =
        names.users.get(lead.responsible_user_id) ??
        String(lead.responsible_user_id);
    else if ((UTM_FIELDS as readonly string[]).includes(dim)) {
      const field = lead.custom_fields_values?.find(
        (f) => f.field_code === dim.toUpperCase(),
      );
      const value = field?.values?.[0]?.value;
      base[dim] =
        value === undefined || value === null || value === ""
          ? null
          : String(value);
    }
  }
  if (!dims.includes("tag")) return [base];
  const tags = lead._embedded?.tags?.map((t) => t.name) ?? [];
  return tags.length
    ? tags.map((tag) => ({ ...base, tag }))
    : [{ ...base, tag: null }];
}

export async function fetchKommoRows(
  who: Who,
  externalId: string,
  fields: string[],
  dims: string[],
  metrics: string[],
  range: Range,
): Promise<Row[]> {
  const { provider, host } = splitKommoId(externalId);
  const withDate = fields.includes("date");
  const names = await readNames(provider, host, who);
  const { from, to } = kommoRange(range);
  const groups = new Map<string, Row>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await callProvider<{
      _embedded?: { leads?: Lead[] };
      _links?: { next?: unknown };
    }>(
      provider,
      who,
      `https://${host}/api/v4/leads?with=tags&limit=${PAGE}&page=${page}&filter[created_at][from]=${from}&filter[created_at][to]=${to}&order[created_at]=asc`,
    );
    const leads = body._embedded?.leads ?? [];
    for (const lead of leads) {
      for (const keys of leadKeys(lead, dims, names, withDate)) {
        const id = JSON.stringify(keys);
        let row = groups.get(id);
        if (!row) {
          row = { ...keys };
          for (const key of metrics) row[key] = 0;
          groups.set(id, row);
        }
        const price = Number(lead.price ?? 0);
        bump(row, "leads", 1);
        bump(row, "won", lead.status_id === WON ? 1 : 0);
        bump(row, "lost", lead.status_id === LOST ? 1 : 0);
        bump(row, "value", price);
        bump(row, "won_value", lead.status_id === WON ? price : 0);
      }
    }
    if (!body._links?.next || leads.length < PAGE) break;
  }
  const rows = [...groups.values()];
  if (withDate)
    rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return rows;
}

function bump(row: Row, key: string, value: number) {
  if (key in row)
    row[key] = Math.round(((row[key] as number) + value) * 100) / 100;
}
