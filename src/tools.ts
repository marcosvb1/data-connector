// Tools for a member's AI client, served by the Gateway at its /mcp address.
// Each runs as the member who called it and reads only their accounts and
// saved queries.
import { ToolError, defineTools } from "@every-app/sdk/server";
import { z } from "zod";
import { accountBrandInput, listAccounts, setAccountBrand } from "@/server/accounts";
import { brandFilterInput } from "@/server/base/brands";
import { DATE_PRESETS, SOURCES, SOURCE_KEYS, fieldsOf } from "@/server/catalog";
import { QueryError, runQuery, type QuerySpec } from "@/server/data";
import { providerState } from "@/server/gateway";
import { getSavedQuery, listSavedQueries } from "@/server/savedQueries";

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5000;

async function query(userId: string, spec: QuerySpec, limit: number, refresh = false) {
  try {
    const result = await runQuery(userId, undefined, spec, { refresh });
    return {
      columns: result.columns,
      totalRows: result.rows.length,
      rows: result.rows.slice(0, limit),
      truncated: result.rows.length > limit,
      range: result.range,
      errors: result.errors,
    };
  } catch (error) {
    if (error instanceof QueryError) throw new ToolError(error.message);
    throw error;
  }
}

const limit = z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT);

export const tools = defineTools(
  {
    list_sources: {
      description: "List the data sources and whether each is set up for you.",
      risk: "read",
      input: z.object({}).strict(),
      handler: async () =>
        Promise.all(
          SOURCE_KEYS.map(async (key) => ({
            source: key,
            name: SOURCES[key].name,
            state:
              SOURCES[key].provider === "local"
                ? ("ready" as const)
                : await providerState(SOURCES[key].provider as Exclude<(typeof SOURCES)[typeof key]["provider"], "local">),
          })),
        ),
    },
    list_accounts: {
      description:
        "List the accounts you added, with their source, account id, name and brand (the company id: a label for filtering and summing; it doesn't change access). Pass brand for one company's accounts, or none for accounts without one.",
      risk: "read",
      input: z.object({ source: z.enum(SOURCE_KEYS).optional(), brand: brandFilterInput }).strict(),
      handler: async ({ source, brand }, { user }) =>
        (await listAccounts(user.id, source, brand)).map((a) => ({
          id: a.id,
          source: a.source,
          account_id: a.externalId,
          name: a.name,
          brand: a.brandId,
        })),
    },
    update_account_brand: {
      description:
        "Set the company (brand id) of one of your accounts (id from list_accounts), or null to clear it. It is a label for filtering and summing; it doesn't change who sees the account.",
      risk: "write",
      input: accountBrandInput,
      handler: async ({ id, brand }, { user }) => {
        if (!(await setAccountBrand(user.id, id, brand))) throw new ToolError("No account with that id.");
        return { id, brand: brand ?? null };
      },
    },
    list_fields: {
      description: "List the fields (dimensions and metrics) a source has, or every source's with 'all'.",
      risk: "read",
      input: z.object({ source: z.enum([...SOURCE_KEYS, "all"]) }).strict(),
      handler: ({ source }) => fieldsOf(source).map(({ key, kind }) => ({ field: key, kind })),
    },
    query_data: {
      description:
        "Fetch rows from your accounts: a source (or 'all'), fields, and a date preset or a from/to range. For 'all', account ids are '<source>__<id>'.",
      risk: "read",
      input: z
        .object({
          source: z.string().describe("A source key from list_sources, or 'all'"),
          fields: z.array(z.string()).min(1).describe("Field keys from list_fields"),
          date_preset: z.enum(Object.keys(DATE_PRESETS) as [string, ...string[]]).optional(),
          date_from: z.string().optional().describe("YYYY-MM-DD"),
          date_to: z.string().optional().describe("YYYY-MM-DD"),
          accounts: z.array(z.string()).optional().describe("Account ids; all when left out"),
          brand: brandFilterInput,
          limit,
        })
        .strict(),
      handler: (input, { user }) =>
        query(
          user.id,
          {
            source: input.source,
            fields: input.fields,
            datePreset: input.date_preset,
            dateFrom: input.date_from,
            dateTo: input.date_to,
            accounts: input.accounts ?? [],
            brand: input.brand,
          },
          input.limit,
        ),
    },
    list_saved_queries: {
      description: "List your saved queries.",
      risk: "read",
      input: z.object({}).strict(),
      handler: async (_input, { user }) =>
        (await listSavedQueries(user.id)).map((q) => ({
          id: q.id,
          name: q.name,
          source: q.source,
          fields: q.fields,
          date_preset: q.datePreset,
          date_from: q.dateFrom,
          date_to: q.dateTo,
          accounts: q.accounts,
        })),
    },
    run_saved_query: {
      description: "Run one of your saved queries by id and return its rows.",
      risk: "read",
      input: z.object({ id: z.string().min(1), limit }).strict(),
      handler: async ({ id, limit: max }, { user }) => {
        const saved = await getSavedQuery(user.id, id);
        if (!saved) throw new ToolError("No saved query with that id. Call list_saved_queries first.");
        return { name: saved.name, ...(await query(user.id, saved, max)) };
      },
    },
  },
  {
    instructions:
      "Call list_accounts and list_fields before query_data. Never guess saved query ids: call list_saved_queries first.",
  },
);

/** What the AI page lists. */
export const TOOL_SUMMARIES = [
  ["list_sources", "Sources and whether each is set up"],
  ["list_accounts", "Your accounts"],
  ["list_fields", "A source's fields"],
  ["query_data", "Rows for a source, fields and dates"],
  ["list_saved_queries", "Your saved queries"],
  ["run_saved_query", "Rows of a saved query"],
] as const;
