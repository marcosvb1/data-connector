import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";
import { z } from "zod";
import * as accounts from "@/server/accounts";
import { SOURCES, SOURCE_KEYS } from "@/server/catalog";
import { SourceError, connectLink, providerState } from "@/server/gateway";
import { listAvailable } from "@/server/providers";

export const getSourcesPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(async ({ context: { user } }) => {
    const returnTo = new URL("/", getRequest().url).href;
    const states = {
      "google-data": await providerState("google-data"),
      stripe: await providerState("stripe"),
      shopify: await providerState("shopify"),
    };
    return {
      sources: SOURCE_KEYS.map((key) => {
        const provider = SOURCES[key].provider;
        const state = states[provider];
        return {
          key,
          name: SOURCES[key].name,
          accountNoun: SOURCES[key].accountNoun,
          state,
          connectUrl: state === "connect" ? connectLink(provider, returnTo) : null,
        };
      }),
      accounts: await accounts.listAccounts(user.id),
    };
  });

const availableInput = z
  .object({ source: z.enum(SOURCE_KEYS), shopifyHost: z.string().max(300).optional() })
  .strict();

export const getAvailableAccounts = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => availableInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    try {
      const found = await listAvailable(data.source, undefined, data.shopifyHost);
      const owned = new Set(
        (await accounts.listAccounts(user.id, data.source)).map((a) => a.externalId),
      );
      return {
        accounts: found.map((a) => ({ ...a, added: owned.has(a.externalId) })),
        error: null,
      };
    } catch (error) {
      if (error instanceof SourceError) return { accounts: [], error: error.message };
      throw error;
    }
  });

export const addAccounts = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => accounts.addAccountsInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    if ((await providerState(SOURCES[data.source].provider)) !== "ready") {
      throw new Error(`${SOURCES[data.source].name} isn't set up yet.`);
    }
    // Only accounts the source lists for this member are added.
    const shopifyHost = data.source === "shopify" ? data.accounts[0]?.externalId : undefined;
    const available = new Set(
      (await listAvailable(data.source, undefined, shopifyHost)).map((a) => a.externalId),
    );
    const picked = data.accounts.filter((a) => available.has(a.externalId));
    if (!picked.length) throw new Error("None of those accounts are available.");
    return { added: await accounts.addAccounts(user.id, data.source, picked) };
  });

export const removeAccount = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => accounts.removeAccountInput.parse(data))
  .handler(async ({ data, context: { user } }) => ({
    removed: await accounts.removeAccount(user.id, data.id),
  }));
