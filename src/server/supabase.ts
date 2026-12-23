// The Supabase source: one account per table (or view) of the project the
// Gateway's `supabase` provider holds the secret key for. Its fields are the
// table's own columns: text-like ones are dimensions, numeric ones add a
// sum_<column> metric, and `rows` counts the rows of each group.
import { SourceError, callProvider, type Who } from "@/server/gateway";
import type { AvailableAccount, Range, Row } from "@/server/providers";

const PAGE = 1000;
const MAX_PAGES = 50;
/** A column or table name this source sends to PostgREST as it is. */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Field keys every source has; a column with one of these names is left out. */
const RESERVED = new Set([
  "date",
  "source",
  "account_id",
  "account_name",
  "rows",
]);
const SAO_PAULO_OFFSET = "-03:00";

interface Column {
  name: string;
  /** PostgREST's OpenAPI format: "text", "integer", "timestamp with time zone"... */
  format: string;
  type: string;
}
type Tables = Record<string, Column[]>;

/** "ref", "ref.supabase.co" or the project URL, as the project's host. */
export function normalizeSupabaseHost(value: string): string | null {
  let host = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  if (/^[a-z0-9]{20}$/.test(host)) host = `${host}.supabase.co`;
  return /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(host) ? host : null;
}

/** An account id: `<host>/<table>`. */
export function splitSupabaseId(externalId: string): {
  host: string;
  table: string;
} {
  const slash = externalId.indexOf("/");
  return {
    host: externalId.slice(0, slash),
    table: externalId.slice(slash + 1),
  };
}

const DATE_FORMATS = [
  "timestamp with time zone",
  "timestamp without time zone",
  "date",
];
const PREFERRED_DATES = [
  "created_at",
  "inserted_at",
  "createdAt",
  "created",
  "date",
];

/** The column that dates a table's rows: created_at first, then the first date-like column. */
export function dateColumn(columns: Column[]): Column | null {
  const dated = columns.filter((c) => DATE_FORMATS.includes(c.format));
  for (const name of PREFERRED_DATES) {
    const found = dated.find((c) => c.name === name);
    if (found) return found;
  }
  return dated[0] ?? null;
}

const isNumeric = (c: Column) => c.type === "integer" || c.type === "number";
const isGroupable = (c: Column) =>
  !isNumeric(c) &&
  !DATE_FORMATS.includes(c.format) &&
  !/json|\[\]/.test(c.format);

/** The fields a table offers, past the ones every source has. */
export function tableFields(columns: Column[]) {
  const usable = columns.filter(
    (c) => NAME.test(c.name) && !RESERVED.has(c.name),
  );
  return [
    ...usable
      .filter(isGroupable)
      .map((c) => ({ key: c.name, kind: "dimension" as const })),
    { key: "rows", kind: "metric" as const },
    ...usable
      .filter(isNumeric)
      .map((c) => ({ key: `sum_${c.name}`, kind: "metric" as const })),
  ];
}

/** Every table and view of the project, from PostgREST's OpenAPI root (a secret key reads it). */
export async function readTables(host: string, who: Who): Promise<Tables> {
  const body = await callProvider<{
    definitions?: Record<
      string,
      { properties?: Record<string, { format?: string; type?: string }> }
    >;
  }>("supabase", who, `https://${host}/rest/v1/`);
  const tables: Tables = {};
  for (const [name, def] of Object.entries(body.definitions ?? {})) {
    if (!NAME.test(name)) continue;
    tables[name] = Object.entries(def.properties ?? {}).map(
      ([column, prop]) => ({
        name: column,
        format: prop.format ?? "",
        type: prop.type ?? "",
      }),
    );
  }
  return tables;
}

/** The tables a member can add: those with a column that dates their rows. */
export async function listSupabaseTables(
  hostInput: string,
  who: Who,
): Promise<AvailableAccount[]> {
  const host = normalizeSupabaseHost(hostInput);
  if (!host)
    throw new SourceError(
      "Enter the project's address, like <ref>.supabase.co.",
    );
  const tables = await readTables(host, who);
  return Object.entries(tables)
    .filter(([, columns]) => dateColumn(columns))
    .map(([name]) => ({ externalId: `${host}/${name}`, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The date (in Brasília) a row's date column falls on. */
export function dayOf(value: unknown, column: Column): string | null {
  if (typeof value !== "string" || !value) return null;
  if (column.format !== "timestamp with time zone") return value.slice(0, 10);
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  return new Date(time - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

function nextDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** The PostgREST filter for a range of dates (inclusive), in Brasília for a timestamptz. */
export function rangeFilter(column: Column, range: Range): string[] {
  const zone =
    column.format === "timestamp with time zone" ? SAO_PAULO_OFFSET : "";
  const from =
    column.format === "date" ? range.from : `${range.from}T00:00:00${zone}`;
  const to =
    column.format === "date"
      ? nextDay(range.to)
      : `${nextDay(range.to)}T00:00:00${zone}`;
  return [
    `${column.name}=gte.${encodeURIComponent(from)}`,
    `${column.name}=lt.${encodeURIComponent(to)}`,
  ];
}

/** Rows of one table, grouped by the chosen columns (and date). */
export async function fetchSupabaseRows(
  who: Who,
  externalId: string,
  fields: string[],
  range: Range,
): Promise<Row[]> {
  const { host, table } = splitSupabaseId(externalId);
  const columns = (await readTables(host, who))[table];
  if (!columns)
    throw new SourceError(
      `Supabase: the table "${table}" isn't in the project any more.`,
    );
  const dated = dateColumn(columns);
  if (!dated) throw new SourceError(`Supabase: "${table}" has no date column.`);

  const own = tableFields(columns);
  const dims = own
    .filter((f) => f.kind === "dimension" && fields.includes(f.key))
    .map((f) => f.key);
  const sums = own
    .filter((f) => f.key.startsWith("sum_") && fields.includes(f.key))
    .map((f) => f.key.slice(4));
  const withDate = fields.includes("date");
  const metricKeys = fields.filter(
    (f) => f === "rows" || own.some((o) => o.key === f && o.kind === "metric"),
  );
  const select = [...new Set([dated.name, ...dims, ...sums])].join(",");

  const groups = new Map<string, Row>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = [
      `select=${select}`,
      ...rangeFilter(dated, range),
      `order=${dated.name}.asc`,
      `limit=${PAGE}`,
      `offset=${page * PAGE}`,
    ].join("&");
    const batch = await callProvider<Record<string, unknown>[]>(
      "supabase",
      who,
      `https://${host}/rest/v1/${table}?${query}`,
    );
    if (!Array.isArray(batch)) break;
    for (const record of batch) {
      const keys: Row = {};
      if (withDate) keys.date = dayOf(record[dated.name], dated);
      for (const dim of dims) keys[dim] = cell(record[dim]);
      const id = JSON.stringify(keys);
      let row = groups.get(id);
      if (!row) {
        row = { ...keys };
        for (const key of metricKeys) row[key] = 0;
        groups.set(id, row);
      }
      if ("rows" in row) row.rows = (row.rows as number) + 1;
      for (const column of sums) {
        const key = `sum_${column}`;
        const value = Number(record[column] ?? 0);
        if (key in row && Number.isFinite(value)) {
          row[key] = Math.round(((row[key] as number) + value) * 100) / 100;
        }
      }
    }
    if (batch.length < PAGE) break;
  }
  const rows = [...groups.values()];
  if (withDate)
    rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return rows;
}

function cell(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  return String(value);
}
