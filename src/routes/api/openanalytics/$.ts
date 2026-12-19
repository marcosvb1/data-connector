import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { keyMatches, OaProxyError, readReport, type OaEnv } from "@/server/openanalytics";

// GET /api/openanalytics/api/read/<report or sites>?siteId=&from=&to=&timeZone=&filter=
// Public in the manifest: the caller is another app's Worker, which proves
// itself with x-read-key = READ_API_KEY. Answers keep OpenAnalytics' shape.
export const Route = createFileRoute("/api/openanalytics/$")({
  server: {
    handlers: {
      GET: async ({ request, params }: { request: Request; params: { _splat?: string } }) => {
        const oaEnv = env as unknown as OaEnv;
        if (!(await keyMatches(request.headers.get("x-read-key"), oaEnv.READ_API_KEY)))
          return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        const path = (params._splat ?? "").replace(/^\/+/, "");
        const report = path.startsWith("api/read/") ? path.slice("api/read/".length) : "";
        if (!report) return Response.json({ ok: false, error: "Not found" }, { status: 404 });
        try {
          return Response.json(await readReport(oaEnv, report, new URL(request.url).searchParams), {
            headers: { "cache-control": "no-store" },
          });
        } catch (error) {
          if (error instanceof OaProxyError)
            return Response.json({ ok: false, error: error.message }, { status: error.status });
          return Response.json({ ok: false, error: "Couldn't read OpenAnalytics just now." }, { status: 502 });
        }
      },
    },
  },
});
