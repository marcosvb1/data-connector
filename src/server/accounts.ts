import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { accounts } from "@/db/schema";
import { ACTIVE_BRANDS, brandForHost } from "@/lib/brands";
import { brandInput, brandWhere, parseBrand, type BrandFilter } from "@/server/base/brands";
import { SOURCE_KEYS, type SourceKey } from "@/server/catalog";

export interface Account {
  id: string;
  source: SourceKey;
  externalId: string;
  name: string;
  brandId: string | null;
  createdAt: number;
}

const shown = {
  id: accounts.id,
  source: accounts.source,
  externalId: accounts.externalId,
  name: accounts.name,
  brandId: accounts.brandId,
  createdAt: accounts.createdAt,
};

export function listAccounts(
  userId: string,
  source?: SourceKey,
  brand?: BrandFilter,
): Promise<Account[]> {
  return db
    .select(shown)
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, userId),
        source ? eq(accounts.source, source) : undefined,
        brandWhere(accounts.brandId, brand),
      ),
    )
    .orderBy(asc(accounts.source), asc(accounts.name)) as Promise<Account[]>;
}

export const addAccountsInput = z
  .object({
    source: z.enum(SOURCE_KEYS),
    accounts: z
      .array(
        z.object({
          externalId: z.string().trim().min(1).max(500),
          name: z.string().trim().min(1).max(500),
        }),
      )
      .min(1)
      .max(200),
  })
  .strict();

/**
 * The company (brand) an account most likely belongs to: by its domain (a site, a Search
 * Console property, a store) or by a name that is a company's name (a GA4
 * property called "PasseiMed"). Only a suggestion: the member can change it.
 */
export function guessBrand(externalId: string, name: string): string | null {
  for (const text of [externalId, name]) {
    const host = text.trim().replace(/^sc-domain:/i, "");
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(host) || /^https?:\/\//i.test(host)) {
      const brand = brandForHost(host);
      if (brand) return brand.id;
    }
  }
  const plain = (s: string) =>
    s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const named = plain(name);
  return ACTIVE_BRANDS.find((b) => plain(b.name) === named)?.id ?? null;
}

/** Adds the accounts the member picked; one they already have is left as it is. */
export async function addAccounts(
  userId: string,
  source: SourceKey,
  picked: { externalId: string; name: string }[],
): Promise<number> {
  const now = Date.now();
  const inserted = await db
    .insert(accounts)
    .values(
      picked.map((account) => ({
        id: crypto.randomUUID(),
        userId,
        source,
        externalId: account.externalId,
        name: account.name,
        brandId: guessBrand(account.externalId, account.name),
        createdAt: now,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: accounts.id });
  return inserted.length;
}

/** A empresa é uma etiqueta: filtra e soma, não muda quem vê a conta. */
export const accountBrandInput = z.object({ id: z.string().min(1), brand: brandInput }).strict();

/** True when the member had an account with that id. */
export async function setAccountBrand(userId: string, id: string, brand: unknown): Promise<boolean> {
  const brandId = parseBrand(brand);
  if (brandId === undefined) return true;
  const changed = await db
    .update(accounts)
    .set({ brandId })
    .where(and(eq(accounts.id, id), eq(accounts.userId, userId)))
    .returning({ id: accounts.id });
  return changed.length > 0;
}

export const removeAccountInput = z.object({ id: z.string().min(1) }).strict();

/** True when the member had an account with that id. */
export async function removeAccount(userId: string, id: string): Promise<boolean> {
  const removed = await db
    .delete(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.userId, userId)))
    .returning({ id: accounts.id });
  return removed.length > 0;
}

export function accountsByExternalIds(userId: string, source: SourceKey, ids: string[]) {
  return db
    .select(shown)
    .from(accounts)
    .where(
      and(eq(accounts.userId, userId), eq(accounts.source, source), inArray(accounts.externalId, ids)),
    );
}
