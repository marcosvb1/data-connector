import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { forwardRead, keyMatches, type OaEnv } from "@/server/openanalytics";

// GET /api/openanalytics/api/read/<report or sites>?siteId=&from=&to=&timeZone=&filter=
// Public in the manifest: the caller is another app's Worker, which proves
// itself with x-read-key = READ_API_KEY. Answers are OpenAnalytics' own.
export const Route = createFileRoute("/api/openanalytics/$")({
  server: {
    handlers: {
      GET: async ({ request, params }: { request: Request; params: { _splat?: string } }) => {
        const oaEnv = env as unknown as OaEnv;
        if (!(await keyMatches(request.headers.get("x-read-key"), oaEnv.READ_API_KEY)))
          return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        try {
          return await forwardRead(oaEnv, (params._splat ?? "").replace(/^\/+/, ""), new URL(request.url).search);
        } catch {
          return Response.json({ ok: false, error: "Couldn't reach OpenAnalytics just now." }, { status: 502 });
        }
      },
    },
  },
});
