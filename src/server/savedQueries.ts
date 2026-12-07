import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { savedQueries, syncRuns, syncTasks } from "@/db/schema";
import { querySpecInput, type QuerySpec } from "@/server/data";

export interface SavedQuery extends QuerySpec {
  id: string;
  name: string;
  updatedAt: number;
}

function fromRow(row: typeof savedQueries.$inferSelect): SavedQuery {
  return {
    id: row.id,
    name: row.name,
    source: row.source,
    fields: JSON.parse(row.fields) as string[],
    datePreset: row.datePreset,
    dateFrom: row.dateFrom,
    dateTo: row.dateTo,
    accounts: JSON.parse(row.accountIds) as string[],
    updatedAt: row.updatedAt,
  };
}

export async function listSavedQueries(userId: string): Promise<SavedQuery[]> {
  const rows = await db
    .select()
    .from(savedQueries)
    .where(eq(savedQueries.userId, userId))
    .orderBy(desc(savedQueries.updatedAt));
  return rows.map(fromRow);
}

/** The member's saved query, or null when they have none with the id. */
export async function getSavedQuery(userId: string, id: string): Promise<SavedQuery | null> {
  const [row] = await db
    .select()
    .from(savedQueries)
    .where(and(eq(savedQueries.id, id), eq(savedQueries.userId, userId)));
  return row ? fromRow(row) : null;
}

export const saveQueryInput = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().trim().min(1, "Name is required").max(120),
    spec: querySpecInput,
  })
  .strict();

/** Creates the query, or updates the member's own one with `id`; null when the id isn't theirs. */
export async function saveQuery(
  userId: string,
  input: z.infer<typeof saveQueryInput>,
): Promise<SavedQuery | null> {
  const now = Date.now();
  const values = {
    name: input.name,
    source: input.spec.source,
    fields: JSON.stringify(input.spec.fields),
    datePreset: input.spec.dateFrom ? null : (input.spec.datePreset ?? "last_30d"),
    dateFrom: input.spec.dateFrom ?? null,
    dateTo: input.spec.dateTo ?? null,
    accountIds: JSON.stringify(input.spec.accounts),
    updatedAt: now,
  };
  if (input.id) {
    const [row] = await db
      .update(savedQueries)
      .set(values)
      .where(and(eq(savedQueries.id, input.id), eq(savedQueries.userId, userId)))
      .returning();
    return row ? fromRow(row) : null;
  }
  const [row] = await db
    .insert(savedQueries)
    .values({ id: crypto.randomUUID(), userId, createdAt: now, ...values })
    .returning();
  return fromRow(row!);
}

export const deleteQueryInput = z.object({ id: z.string().min(1) }).strict();

/** Deletes the query and the syncs made from it, with their runs. */
export async function deleteSavedQuery(userId: string, id: string): Promise<boolean> {
  const owned = await getSavedQuery(userId, id);
  if (!owned) return false;
  const tasks = await db
    .select({ id: syncTasks.id })
    .from(syncTasks)
    .where(and(eq(syncTasks.queryId, id), eq(syncTasks.userId, userId)));
  await db.batch([
    ...tasks.map((task) => db.delete(syncRuns).where(eq(syncRuns.taskId, task.id))),
    db.delete(syncTasks).where(and(eq(syncTasks.queryId, id), eq(syncTasks.userId, userId))),
    db.delete(savedQueries).where(and(eq(savedQueries.id, id), eq(savedQueries.userId, userId))),
  ] as unknown as Parameters<typeof db.batch>[0]);
  return true;
}
