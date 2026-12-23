// A query over a member's accounts: validated, served from the cache when it
// is younger than six hours, otherwise fetched from each source, shaped to
// the chosen fields and cached.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { queryCache } from "@/db/schema";
import { listAccounts, type Account } from "@/server/accounts";
import { brandFilterInput } from "@/server/base/brands";
import {
  DATE_PRESETS,
  SOURCES,
  SOURCE_KEYS,
  fieldsOf,
  isDatePreset,
  isSourceKey,
  presetRange,
  type SourceKey,
} from "@/server/catalog";
import { SourceError, type Who } from "@/server/gateway";
import { fetchFormRows } from "@/server/forms";
import { fetchRows, type Row } from "@/server/providers";
import { readTables, splitSupabaseId, tableFields } from "@/server/supabase";

export const CACHE_MAX_AGE_MS = 6 * 3600 * 1000;
const CACHE_MAX_BYTES = 1_500_000;

/** A request a person can fix: the API answers it as 400. */
export class QueryError extends Error {}

export const querySpecInput = z.object({
  source: z.string().min(1).max(40),
  fields: z.array(z.string().min(1).max(60)).max(60),
  datePreset: z.string().max(20).nullish(),
  dateFrom: z.string().max(10).nullish(),
  dateTo: z.string().max(10).nullish(),
  accounts: z.array(z.string().min(1).max(600)).max(200).default([]),
  /** Só as contas desta empresa (etiqueta). Não fica na consulta salva. */
  brand: brandFilterInput,
});
export type QuerySpec = z.infer<typeof querySpecInput>;

export interface QueryResult {
  columns: string[];
  rows: Row[];
  errors: { source: SourceKey; message: string }[];
  range: { from: string; to: string };
  fetchedAt: number;
  cached: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A source's fields for this member. Supabase's are the columns of the
 * tables they added, read from the project; a project that can't be read
 * adds none. Every other source's are fixed (fieldsOf).
 */
export async function fieldsFor(userId: string, source: SourceKey | "all", who?: Who) {
  const fixed = fieldsOf(source);
  if (source !== "supabase") return fixed;
  const tables = await listAccounts(userId, "supabase");
  const byHost = new Map<string, string[]>();
  for (const account of tables) {
    const { host, table } = splitSupabaseId(account.externalId);
    byHost.set(host, [...(byHost.get(host) ?? []), table]);
  }
  const out = new Map(fixed.map((f) => [f.key, f]));
  for (const [host, names] of byHost) {
    try {
      const project = await readTables(host, who);
      for (const name of names) {
        for (const field of tableFields(project[name] ?? [])) {
          if (!out.has(field.key)) out.set(field.key, field);
        }
      }
    } catch (error) {
      if (!(error instanceof SourceError)) throw error;
    }
  }
  return [...out.values()];
}

/** The source, fields, dates and accounts a spec asks for, or a QueryError. */
export async function resolveQuery(userId: string, spec: QuerySpec, who?: Who) {
  const source = spec.source;
  if (source !== "all" && !isSourceKey(source)) {
    throw new QueryError(
      `Unknown source "${source}". Use one of: ${[...SOURCE_KEYS, "all"].join(", ")}.`,
    );
  }
  const fields = [...new Set(spec.fields.map((f) => f.trim()).filter(Boolean))];
  if (fields.length === 0) {
    throw new QueryError("Give fields: a comma-separated list such as date,sessions.");
  }
  const known = new Set((await fieldsFor(userId, source, who)).map((f) => f.key));
  const unknown = fields.filter((f) => !known.has(f));
  if (unknown.length) {
    throw new QueryError(
      `Unknown field${unknown.length > 1 ? "s" : ""} for ${source}: ${unknown.join(", ")}. Available: ${[...known].join(", ")}.`,
    );
  }

  let range: { from: string; to: string };
  if (spec.dateFrom || spec.dateTo) {
    if (!DATE.test(spec.dateFrom ?? "") || !DATE.test(spec.dateTo ?? "")) {
      throw new QueryError("date_from and date_to must both be dates like 2026-01-31.");
    }
    if (spec.dateFrom! > spec.dateTo!) {
      throw new QueryError("date_from must be on or before date_to.");
    }
    range = { from: spec.dateFrom!, to: spec.dateTo! };
  } else {
    const preset = spec.datePreset ?? "last_30d";
    if (!isDatePreset(preset)) {
      throw new QueryError(
        `Unknown date_preset "${preset}". Use one of: ${Object.keys(DATE_PRESETS).join(", ")}.`,
      );
    }
    range = presetRange(preset);
  }

  const owned = await listAccounts(userId, source === "all" ? undefined : source, spec.brand);
  if (owned.length === 0) {
    throw new QueryError(
      spec.brand
        ? `No accounts of that company for ${source === "all" ? "any source" : SOURCES[source].name}. Set an account's company on the Sources page.`
        : `No connected accounts for ${source === "all" ? "any source" : SOURCES[source].name}. Add one on the Sources page of this app.`,
    );
  }
  const idOf = (account: Account) =>
    source === "all" ? `${account.source}__${account.externalId}` : account.externalId;
  let chosen = owned;
  if (spec.accounts.length) {
    const wanted = new Set(spec.accounts);
    chosen = owned.filter((account) => wanted.has(idOf(account)));
    if (chosen.length === 0) {
      throw new QueryError(
        `None of the selected accounts are connected. Connected: ${owned.map((a) => `${idOf(a)} (${a.name})`).join(", ")}.`,
      );
    }
  }
  const columns = source === "all" && !fields.includes("source") ? ["source", ...fields] : fields;
  return { source, fields, columns, range, accounts: chosen, idOf };
}

async function cacheKey(userId: string, parts: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([userId, parts])),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function runQuery(
  userId: string,
  who: Who,
  spec: QuerySpec,
  options: { refresh?: boolean; now?: number } = {},
): Promise<QueryResult> {
  const query = await resolveQuery(userId, spec, who);
  const now = options.now ?? Date.now();
  const key = await cacheKey(userId, [
    query.source,
    query.columns,
    query.range,
    query.accounts.map((a) => `${a.source}__${a.externalId}`).sort(),
  ]);

  if (!options.refresh) {
    const [hit] = await db.select().from(queryCache).where(eq(queryCache.key, key));
    if (hit && hit.userId === userId && now - hit.fetchedAt < CACHE_MAX_AGE_MS) {
      const payload = JSON.parse(hit.payload) as { rows: Row[] };
      return {
        columns: query.columns,
        rows: payload.rows,
        errors: [],
        range: query.range,
        fetchedAt: hit.fetchedAt,
        cached: true,
      };
    }
  }

  const rows: Row[] = [];
  const errors: QueryResult["errors"] = [];
  const failed = new Set<SourceKey>();
  for (const account of query.accounts) {
    const source = account.source;
    if (failed.has(source)) continue;
    const own = new Set(SOURCES[source].fields.map((f) => f.key));
    // With every source, one that has none of the chosen fields adds nothing.
    if (query.source === "all" && !query.fields.some((f) => own.has(f))) continue;
    try {
      const fetched =
        source === "forms"
          ? await fetchFormRows(userId, account.externalId, query.fields, query.range)
          : await fetchRows(source, who, account.externalId, query.fields, query.range);
      for (const raw of fetched) {
        const full: Row = {
          ...raw,
          source,
          account_id: account.externalId,
          account_name: account.name,
        };
        rows.push(Object.fromEntries(query.columns.map((c) => [c, full[c] ?? null])));
      }
    } catch (error) {
      if (!(error instanceof SourceError)) throw error;
      failed.add(source);
      errors.push({ source, message: error.message });
    }
  }
  if (query.fields.includes("date")) {
    rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }

  if (errors.length === 0) {
    const payload = JSON.stringify({ rows });
    if (payload.length <= CACHE_MAX_BYTES) {
      await db
        .insert(queryCache)
        .values({ key, userId, payload, fetchedAt: now })
        .onConflictDoUpdate({ target: queryCache.key, set: { payload, fetchedAt: now } });
    }
  }
  return { columns: query.columns, rows, errors, range: query.range, fetchedAt: now, cached: false };
}

/** Rows as CSV, with a header row. */
export function toCsv(columns: string[], rows: Row[]): string {
  const cell = (value: unknown) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [columns.map(cell).join(","), ...rows.map((row) => columns.map((c) => cell(row[c])).join(","))].join("\r\n") + "\r\n";
}
