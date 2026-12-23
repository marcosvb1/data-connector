// Calls to the providers, through the Gateway: it holds every key and each
// member's Google connection, and adds them to the call. `who` is left out
// while a member's request is being served (the call is theirs), and names
// the member for background work (a scheduled sync).
import { env } from "cloudflare:workers";
import {
  ConfigurationError,
  connectUrl,
  gatewayRefusal,
  integrationFetch,
  integrationStatus,
} from "@every-app/sdk/server";

export type Who = { background: true; userId: string } | undefined;
export type Provider =
  | "google-data"
  | "stripe"
  | "shopify"
  | "supabase"
  | KommoProvider;

/**
 * One Kommo account per provider: each holds its own long-lived token and its
 * host (KOMMO_<NAME>_HOST). Specs in .everyapp/providers/.
 */
export const KOMMO_PROVIDERS = ["kommo-passei", "kommo-imei"] as const;
export type KommoProvider = (typeof KOMMO_PROVIDERS)[number];

/** The Google provider this app bundles (.everyapp/providers/google-data.json). */
export const GOOGLE = "google-data";

/** A problem with one source a person can read and act on. */
export class SourceError extends Error {}

const MESSAGES: Record<string, string> = {
  integration_not_configured: "isn't set up on the Gateway yet.",
  integration_not_connected: "needs your account connected first.",
  capability_not_requested: "isn't allowed for this app.",
};

const LABELS: Record<Provider, string> = {
  "google-data": "Google",
  stripe: "Stripe",
  shopify: "Shopify",
  supabase: "Supabase",
  "kommo-passei": "Kommo (Passei)",
  "kommo-imei": "Kommo (IMEI)",
};

const BINDING_ORIGIN = "http://every-app-gateway.internal";

function fetcherFor(provider: Provider, who: Who): typeof fetch {
  const binding = (env as unknown as Record<string, unknown>)[
    "EVERY_APP_GATEWAY"
  ] as Fetcher | undefined;
  if (provider === "shopify" && binding) {
    // The SDK's integrationFetch() sends a Shopify call only to hosts the
    // catalog lists, and Shopify's host is the Gateway's SHOPIFY_HOST, so
    // the call goes to the Gateway's proxy path directly. The key is the
    // organization's: the call names no member.
    return (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      return binding.fetch(
        `${BINDING_ORIGIN}/api/integrations/shopify/${url.host}${url.pathname}${url.search}`,
        init as RequestInit,
      );
    };
  }
  try {
    return integrationFetch({ env, provider, ...(who ? { for: who } : {}) });
  } catch (error) {
    if (error instanceof ConfigurationError) {
      throw new SourceError(`${LABELS[provider]} ${MESSAGES.integration_not_configured}`);
    }
    throw error;
  }
}

/** A JSON call to a provider; a refusal or a failed answer is a SourceError. */
export async function callProvider<T>(
  provider: Provider,
  who: Who,
  url: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetcherFor(provider, who)(url, init);
  // Kommo answers an empty page as 204, with no body.
  if (response.status === 204) return {} as T;
  if (response.ok) return (await response.json()) as T;
  const refusal = await gatewayRefusal(response.clone());
  if (refusal) {
    throw new SourceError(
      `${LABELS[provider]} ${MESSAGES[refusal.code] ?? `refused the call: ${refusal.message}`}`,
    );
  }
  const text = await response.text().catch(() => "");
  throw new SourceError(
    `${LABELS[provider]} answered ${response.status}${text ? `: ${text.slice(0, 300)}` : ""}`,
  );
}

export type ProviderState = "ready" | "connect" | "needs_setup";

/** Whether a provider can be called for the member being served. */
export async function providerState(
  provider: Provider,
  who?: Who,
  needScopes: string[] = [],
): Promise<ProviderState> {
  try {
    const status = (await integrationStatus({
      env,
      provider,
      ...(who ? { for: who } : {}),
    })) as {
      requested?: boolean;
      configured?: boolean;
      ready?: boolean;
      connection?: { ready?: boolean; missingScopes?: string[] } | null;
    };
    if (!status.requested || !status.configured) return "needs_setup";
    if (provider === GOOGLE) {
      const missing = status.connection?.missingScopes ?? [];
      if (needScopes.some((scope) => missing.includes(scope))) return "connect";
      return status.connection?.ready ? "ready" : "connect";
    }
    return status.ready ? "ready" : "needs_setup";
  } catch (error) {
    if (error instanceof ConfigurationError) return "needs_setup";
    throw error;
  }
}

/** Where a member connects their Google account, then comes back to `returnTo`. */
export function connectLink(provider: Provider, returnTo: string): string | null {
  try {
    return connectUrl({ env, provider, returnTo });
  } catch (error) {
    if (error instanceof ConfigurationError) return null;
    throw error;
  }
}
