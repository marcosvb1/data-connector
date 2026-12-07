import { createFileRoute } from "@tanstack/react-router";
import { getEveryAppUser } from "@every-app/sdk/server";
import { env } from "cloudflare:workers";
import { QueryError, runQuery, toCsv } from "@/server/data";

// The data API for BI tools and scripts: GET /api/data/<source or all>.
// Private like every route: a script authenticates with the member's
// Gateway personal access token, and answers come from their accounts only.
export const Route = createFileRoute("/api/data/$source")({
  server: {
    handlers: {
      GET: async ({ request, params }: { request: Request; params: { source: string } }) => {
        const user = await getEveryAppUser(request, env);
        if (!user) return Response.json({ error: "Sign in through the Gateway." }, { status: 401 });
        const search = new URL(request.url).searchParams;
        const list = (name: string) =>
          (search.get(name) ?? "")
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean);
        const format = search.get("format") ?? "json";
        if (format !== "json" && format !== "csv") {
          return Response.json({ error: 'format must be "json" or "csv".' }, { status: 400 });
        }
        try {
          const result = await runQuery(
            user.id,
            undefined,
            {
              source: params.source,
              fields: list("fields"),
              datePreset: search.get("date_preset"),
              dateFrom: search.get("date_from"),
              dateTo: search.get("date_to"),
              accounts: list("select_accounts"),
            },
            { refresh: ["1", "true"].includes(search.get("refresh") ?? "") },
          );
          if (format === "csv") {
            return new Response(toCsv(result.columns, result.rows), {
              headers: { "content-type": "text/csv; charset=utf-8" },
            });
          }
          return Response.json({
            data: result.rows,
            ...(result.errors.length ? { errors: result.errors } : {}),
          });
        } catch (error) {
          if (error instanceof QueryError) {
            return Response.json({ error: error.message }, { status: 400 });
          }
          throw error;
        }
      },
    },
  },
});
