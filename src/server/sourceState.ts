// Whether each source can be used: its provider on the Gateway is set up,
// and, for Google, the member's account is connected.
import { SOURCES, type SourceKey } from "@/server/catalog";
import {
  KOMMO_PROVIDERS,
  providerState,
  type ProviderState,
  type Who,
} from "@/server/gateway";

export async function sourceState(
  source: SourceKey,
  who?: Who,
): Promise<ProviderState> {
  const provider = SOURCES[source].provider;
  if (provider === "local") return "ready";
  if (provider === "kommo") {
    // Ready once any Kommo account's token is on the Gateway.
    for (const kommo of KOMMO_PROVIDERS) {
      if ((await providerState(kommo, who)) === "ready") return "ready";
    }
    return "needs_setup";
  }
  return providerState(provider, who);
}
