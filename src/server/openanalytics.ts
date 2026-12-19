// OpenAnalytics for the other apps: the Form Builder and Open Links read
// through here, so only the Data Connector talks to OpenAnalytics. It passes
// `/api/read/*` on to analytics.<gateway host> with OpenAnalytics' read key
// (OPENANALYTICS_READ_KEY); callers prove themselves with READ_API_KEY.
// A fetch() to another app on the same zone needs the Worker's
// global_fetch_strictly_public flag (cloudflare.config.ts), or it goes to the
// zone's origin and answers 522.
import { gatewayUrl } from "@every-app/sdk/server";

export interface OaEnv {
  GATEWAY_URL?: string;
  OPENANALYTICS_READ_KEY?: string;
  READ_API_KEY?: string;
}

/** Constant-time comparison of the caller's key with READ_API_KEY. */
export async function keyMatches(given: string | null, expected: string | undefined): Promise<boolean> {
  if (!given || !expected) return false;
  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

const READ_PATH = /^api\/read\/[a-z][a-z0-9-]{1,40}$/;

/** OpenAnalytics' address beside the Gateway: analytics.<gateway host>. */
export function analyticsOrigin(env: OaEnv): string {
  const gateway = new URL(gatewayUrl(env));
  return `${gateway.protocol}//analytics.${gateway.host}`;
}

/** Passes one read on to OpenAnalytics and hands its answer back. */
export async function forwardRead(env: OaEnv, path: string, search: string): Promise<Response> {
  if (!READ_PATH.test(path)) return Response.json({ ok: false, error: "Not found" }, { status: 404 });
  const key = env.OPENANALYTICS_READ_KEY?.trim();
  if (!key)
    return Response.json({ ok: false, error: "The Data Connector has no OPENANALYTICS_READ_KEY." }, { status: 503 });
  const upstream = await fetch(`${analyticsOrigin(env)}/${path}${search}`, {
    headers: { "x-read-key": key, accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (upstream.status === 401)
    return Response.json({ ok: false, error: "OpenAnalytics refused the Data Connector's key." }, { status: 502 });
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" },
  });
}
