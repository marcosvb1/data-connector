import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { accounts } from "@/db/schema";
import { SOURCE_KEYS, type SourceKey } from "@/server/catalog";

export interface Account {
  id: string;
  source: SourceKey;
  externalId: string;
  name: string;
  createdAt: number;
}

const shown = {
  id: accounts.id,
  source: accounts.source,
  externalId: accounts.externalId,
  name: accounts.name,
  createdAt: accounts.createdAt,
};

export function listAccounts(userId: string, source?: SourceKey): Promise<Account[]> {
  return db
    .select(shown)
    .from(accounts)
    .where(
      source
        ? and(eq(accounts.userId, userId), eq(accounts.source, source))
        : eq(accounts.userId, userId),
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
        createdAt: now,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: accounts.id });
  return inserted.length;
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
