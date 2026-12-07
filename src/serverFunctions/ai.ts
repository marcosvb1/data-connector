import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";
import { ConfigurationError, gatewayUrl } from "@every-app/sdk/server";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";
import { TOOL_SUMMARIES } from "@/tools";

/** The Gateway's MCP address, where an AI client reaches this app's tools. */
export const getAiPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(() => {
    let mcpUrl: string | null = null;
    try {
      mcpUrl = `${new URL(gatewayUrl(env)).origin}/mcp`;
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
    }
    return { mcpUrl, tools: TOOL_SUMMARIES.map(([name, text]) => [name, text] as [string, string]) };
  });
