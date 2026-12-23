import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";
import { z } from "zod";
import * as accounts from "@/server/accounts";
import { SOURCES, SOURCE_KEYS } from "@/server/catalog";
import { SourceError, connectLink } from "@/server/gateway";
import { listResponseForms } from "@/server/forms";
import { listAvailable } from "@/server/providers";
import { sourceState } from "@/server/sourceState";
import { splitSupabaseId } from "@/server/supabase";
import { splitKommoId } from "@/server/kommo";

export const getSourcesPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(async ({ context: { user } }) => {
    const returnTo = new URL("/", getRequest().url).href;
    // Forms come from the Form Builder app: nothing to set up there.
    const states = await Promise.all(SOURCE_KEYS.map((key) => sourceState(key)));
    return {
      sources: SOURCE_KEYS.map((key, i) => {
        const provider = SOURCES[key].provider;
        const state = states[i]!;
        return {
          key,
          name: SOURCES[key].name,
          accountNoun: SOURCES[key].accountNoun,
          state,
          connectUrl:
            state === "connect" && provider === "google-data" ? connectLink(provider, returnTo) : null,
        };
      }),
      accounts: await accounts.listAccounts(user.id),
    };
  });

const availableInput = z
  .object({ source: z.enum(SOURCE_KEYS), host: z.string().max(300).optional() })
  .strict();

export const getAvailableAccounts = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => availableInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    try {
      const found =
        data.source === "forms"
          ? await listResponseForms(user.id)
          : await listAvailable(data.source, undefined, data.host);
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
    if ((await sourceState(data.source)) !== "ready") {
      throw new Error(`${SOURCES[data.source].name} isn't set up yet.`);
    }
    // Only accounts the source lists for this member are added.
    const available = new Set(
      (data.source === "forms"
        ? await listResponseForms(user.id)
        : await listAvailable(data.source, undefined, hostOf(data.source, data.accounts[0]?.externalId))
      ).map((a) => a.externalId),
    );
    const picked = data.accounts.filter((a) => available.has(a.externalId));
    if (!picked.length) throw new Error("None of those accounts are available.");
    return { added: await accounts.addAccounts(user.id, data.source, picked) };
  });

export const setAccountBrand = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => accounts.accountBrandInput.parse(data))
  .handler(async ({ data, context: { user } }) => ({
    changed: await accounts.setAccountBrand(user.id, data.id, data.brand),
  }));

export const removeAccount = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => accounts.removeAccountInput.parse(data))
  .handler(async ({ data, context: { user } }) => ({
    removed: await accounts.removeAccount(user.id, data.id),
  }));

/** The address an account id was found at, to list that source again. */
function hostOf(source: string, externalId: string | undefined): string | undefined {
  if (!externalId) return undefined;
  if (source === "shopify") return externalId;
  if (source === "supabase") return splitSupabaseId(externalId).host;
  if (source === "kommo") return splitKommoId(externalId).host;
  return undefined;
}
