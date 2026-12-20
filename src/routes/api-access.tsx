import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AppShell } from "@/client/components/AppShell";
import { Choice } from "@/client/components/Choice";
import { CopyButton } from "@/client/components/CopyButton";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { Label } from "@/client/components/ui/label";
import { getApiPage } from "@/serverFunctions/query";

type Search = { saved?: string; spec?: string };

export const Route = createFileRoute("/api-access")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    ...(typeof search.saved === "string" ? { saved: search.saved } : {}),
    ...(typeof search.spec === "string" ? { spec: search.spec } : {}),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => {
    let spec: unknown;
    try {
      spec = deps.spec ? JSON.parse(deps.spec) : undefined;
    } catch {
      spec = undefined;
    }
    return getApiPage({ data: { saved: deps.saved, spec } });
  },
  head: () => ({ meta: [{ title: "Data API · Data Connector" }] }),
  component: ApiPage,
});

function ApiPage() {
  const { url, openId, savedQueries } = Route.useLoaderData();
  const navigate = useNavigate();
  const csv = url ? `${url}&format=csv` : null;

  return (
    <AppShell>
      <PageHeader title="Data API" />

      {savedQueries.length ? (
        <div className="max-w-sm space-y-1.5">
          <Label htmlFor="api-query">Saved query</Label>
          <Choice
            id="api-query"
            testId="api-query-select"
            value={openId}
            placeholder="Pick a saved query"
            items={savedQueries.map((q) => ({ value: q.id, label: q.name }))}
            onChange={(saved) => navigate({ to: "/api-access", search: { saved } })}
          />
        </div>
      ) : null}

      {url && csv ? (
        <Card>
          <CardHeader>
            <CardTitle>Request</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <UrlLine label="JSON" value={url} testId="api-url" />
            <UrlLine label="CSV" value={csv} testId="api-url-csv" />
            <p className="text-muted-foreground">
              Send a personal access token from your Gateway as <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>.
              Add <code className="font-mono">refresh=true</code> to skip rows cached in the last 6 hours.
            </p>
            <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">{`curl -H "Authorization: Bearer $TOKEN" \\\n  "${url}"`}</pre>
          </CardContent>
        </Card>
      ) : (
        <EmptyState title="No query open" description="Pick a saved query, or open one on the Query page and choose API URL." />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Parameters</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            {PARAMS.map(([name, text]) => (
              <div key={name} className="contents">
                <dt className="font-mono text-xs leading-5">{name}</dt>
                <dd className="text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </AppShell>
  );
}

const PARAMS = [
  ["/api/data/<source>", "ga4, gsc, stripe, shopify, or all"],
  ["fields", "Comma-separated field keys (required)"],
  ["date_preset", "today, yesterday, last_7d, last_30d, last_90d, this_month or last_month"],
  ["date_from, date_to", "A range as YYYY-MM-DD, instead of a preset"],
  ["select_accounts", "Comma-separated account ids; with all, as <source>__<id>"],
  ["format", "json (default) or csv"],
] as const;

function UrlLine({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <CopyButton value={value} successMessage="URL copied" />
      </div>
      <code data-testid={testId} className="block rounded-lg bg-muted p-3 font-mono text-xs break-all">
        {value}
      </code>
    </div>
  );
}
