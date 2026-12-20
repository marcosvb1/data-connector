import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/client/components/AppShell";
import { CopyButton } from "@/client/components/CopyButton";
import { PageHeader } from "@/client/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { getAiPage } from "@/serverFunctions/ai";

export const Route = createFileRoute("/ai")({
  loader: () => getAiPage(),
  head: () => ({ meta: [{ title: "AI tools · Data Connector" }] }),
  component: AiPage,
});

function AiPage() {
  const { mcpUrl, tools } = Route.useLoaderData();
  return (
    <AppShell>
      <PageHeader title="AI tools" description="Ask an AI chat about your data. It reads only your accounts and saved queries." />
      <Card>
        <CardHeader>
          <CardTitle>Connect</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>Add this address as a custom connector (MCP server) in Claude, ChatGPT or another AI client, then sign in with your Gateway account.</p>
          {mcpUrl ? (
            <div className="flex items-center gap-2">
              <code data-testid="mcp-url" className="min-w-0 flex-1 rounded-lg bg-muted p-3 font-mono text-xs break-all">
                {mcpUrl}
              </code>
              <CopyButton value={mcpUrl} successMessage="Address copied" />
            </div>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Tools</CardTitle>
        </CardHeader>
        <CardContent>
          <dl data-testid="tools" className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            {tools.map(([name, text]) => (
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
