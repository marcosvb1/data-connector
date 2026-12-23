import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";
import { z } from "zod";
import { listAccounts } from "@/server/accounts";
import { DATE_PRESETS, SOURCES, SOURCE_KEYS, fieldsOf } from "@/server/catalog";
import { QueryError, fieldsFor, querySpecInput, runQuery } from "@/server/data";
import * as saved from "@/server/savedQueries";

export const getQueryPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => z.object({ saved: z.string().optional() }).parse(data ?? {}))
  .handler(async ({ data, context: { user } }) => {
    const open = data.saved ? await saved.getSavedQuery(user.id, data.saved) : null;
    return {
      sources: [
        { key: "all", name: "All sources", fields: fieldsOf("all") },
        ...(await Promise.all(
          SOURCE_KEYS.map(async (key) => ({
            key,
            name: SOURCES[key].name,
            fields: await fieldsFor(user.id, key),
          })),
        )),
      ],
      presets: Object.entries(DATE_PRESETS).map(([value, label]) => ({ value, label })),
      accounts: await listAccounts(user.id),
      savedQueries: (await saved.listSavedQueries(user.id)).map((q) => ({ id: q.id, name: q.name })),
      open,
      missing: Boolean(data.saved && !open),
    };
  });

export const runQueryFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) =>
    z.object({ spec: querySpecInput, refresh: z.boolean().default(false) }).strict().parse(data),
  )
  .handler(async ({ data, context: { user } }) => {
    try {
      const result = await runQuery(user.id, undefined, data.spec, { refresh: data.refresh });
      return { result, error: null };
    } catch (error) {
      if (error instanceof QueryError) return { result: null, error: error.message };
      throw error;
    }
  });

export const saveQueryFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => saved.saveQueryInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    const query = await saved.saveQuery(user.id, data);
    if (!query) throw new Error("That saved query no longer exists.");
    return { id: query.id };
  });

export const deleteQueryFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => saved.deleteQueryInput.parse(data))
  .handler(async ({ data, context: { user } }) => ({
    deleted: await saved.deleteSavedQuery(user.id, data.id),
  }));

/** The data API URL for a query, on the host this request came to. */
export const getApiPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) =>
    z
      .object({ saved: z.string().optional(), spec: querySpecInput.optional() })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context: { user } }) => {
    const savedQueries = await saved.listSavedQueries(user.id);
    const open = data.saved ? savedQueries.find((q) => q.id === data.saved) : undefined;
    const spec = open ?? data.spec ?? null;
    const origin = new URL(getRequest().url).origin;
    let url: string | null = null;
    if (spec && spec.fields.length) {
      const params = new URLSearchParams({ fields: spec.fields.join(",") });
      if (spec.dateFrom && spec.dateTo) {
        params.set("date_from", spec.dateFrom);
        params.set("date_to", spec.dateTo);
      } else {
        params.set("date_preset", spec.datePreset ?? "last_30d");
      }
      if (spec.accounts.length) params.set("select_accounts", spec.accounts.join(","));
      url = `${origin}/api/data/${encodeURIComponent(spec.source)}?${params}`;
    }
    return {
      url,
      openName: open?.name ?? null,
      openId: open?.id ?? null,
      savedQueries: savedQueries.map((q) => ({ id: q.id, name: q.name })),
    };
  });
