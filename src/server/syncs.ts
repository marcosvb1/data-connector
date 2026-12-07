// Sync tasks: a saved query's rows written over one spreadsheet tab, on a
// schedule, now, or for a past date range. Each run is recorded.
import { and, asc, desc, eq, lte, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { syncRuns, syncTasks } from "@/db/schema";
import { runQuery } from "@/server/data";
import { SourceError, callProvider } from "@/server/gateway";
import { getSavedQuery } from "@/server/savedQueries";

export const SHEETS = "google-data" as const;
/** The scopes a sync needs on the Google connection. */
export const SHEETS_SCOPES = ["spreadsheets", "drive.metadata.readonly"];
const STALE_RUN_MS = 15 * 60 * 1000;

export type SyncTask = typeof syncTasks.$inferSelect & { queryName: string | null };
export type SyncRun = typeof syncRuns.$inferSelect;

/** The next run after `now`: the next full hour, or the next midnight UTC. */
export function nextRunAfter(schedule: "daily" | "hourly", now = Date.now()): number {
  const hour = 3600_000;
  if (schedule === "hourly") return Math.floor(now / hour) * hour + hour;
  const day = 24 * hour;
  return Math.floor(now / day) * day + day;
}

export async function listSpreadsheets(userId: string) {
  const body = await callProvider<{ files?: { id: string; name: string }[] }>(
    SHEETS,
    { background: true, userId },
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent("mimeType='application/vnd.google-apps.spreadsheet' and trashed=false")}&fields=${encodeURIComponent("files(id,name)")}&orderBy=modifiedTime%20desc&pageSize=100`,
  );
  return body.files ?? [];
}

export async function listTasks(userId: string): Promise<SyncTask[]> {
  const tasks = await db
    .select()
    .from(syncTasks)
    .where(eq(syncTasks.userId, userId))
    .orderBy(asc(syncTasks.name));
  return Promise.all(
    tasks.map(async (task) => ({
      ...task,
      queryName: (await getSavedQuery(userId, task.queryId))?.name ?? null,
    })),
  );
}

export async function getTask(userId: string, id: string) {
  const [task] = await db
    .select()
    .from(syncTasks)
    .where(and(eq(syncTasks.id, id), eq(syncTasks.userId, userId)));
  if (!task) return null;
  const runs = await db
    .select()
    .from(syncRuns)
    .where(eq(syncRuns.taskId, id))
    .orderBy(desc(syncRuns.createdAt))
    .limit(50);
  const query = await getSavedQuery(userId, task.queryId);
  return { task: { ...task, queryName: query?.name ?? null }, runs };
}

export const createTaskInput = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    queryId: z.string().min(1, "Pick a saved query"),
    spreadsheetId: z.string().trim().min(1, "Pick a spreadsheet").max(200),
    spreadsheetName: z.string().max(300).nullish(),
    tab: z.string().trim().min(1, "Tab is required").max(100),
    schedule: z.enum(["daily", "hourly"]),
    active: z.boolean(),
  })
  .strict();

export async function createTask(userId: string, input: z.infer<typeof createTaskInput>) {
  if (!(await getSavedQuery(userId, input.queryId))) return null;
  const now = Date.now();
  const [task] = await db
    .insert(syncTasks)
    .values({
      id: crypto.randomUUID(),
      userId,
      ...input,
      spreadsheetName: input.spreadsheetName ?? null,
      nextRunAt: nextRunAfter(input.schedule, now),
      createdAt: now,
    })
    .returning();
  return task!;
}

export const updateTaskInput = z
  .object({
    id: z.string().min(1),
    active: z.boolean().optional(),
    schedule: z.enum(["daily", "hourly"]).optional(),
  })
  .strict();

export async function updateTask(userId: string, input: z.infer<typeof updateTaskInput>) {
  const { id, ...change } = input;
  const set: Partial<typeof syncTasks.$inferInsert> = { ...change };
  if (change.schedule) set.nextRunAt = nextRunAfter(change.schedule);
  const [task] = await db
    .update(syncTasks)
    .set(set)
    .where(and(eq(syncTasks.id, id), eq(syncTasks.userId, userId)))
    .returning();
  return task ?? null;
}

export async function deleteTask(userId: string, id: string): Promise<boolean> {
  const [task] = await db
    .select({ id: syncTasks.id })
    .from(syncTasks)
    .where(and(eq(syncTasks.id, id), eq(syncTasks.userId, userId)));
  if (!task) return false;
  await db.batch([
    db.delete(syncRuns).where(eq(syncRuns.taskId, id)),
    db.delete(syncTasks).where(and(eq(syncTasks.id, id), eq(syncTasks.userId, userId))),
  ]);
  return true;
}

export const startRunInput = z
  .object({
    id: z.string().min(1),
    backfill: z
      .object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "From must be a date"),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "To must be a date"),
      })
      .refine((range) => range.from <= range.to, "From must be on or before To")
      .optional(),
  })
  .strict();

/** Records a queued run of the member's task; null when the task isn't theirs. */
export async function queueRun(
  userId: string,
  taskId: string,
  kind: SyncRun["kind"],
  range?: { from: string; to: string },
): Promise<SyncRun | null> {
  const [task] = await db
    .select({ id: syncTasks.id })
    .from(syncTasks)
    .where(and(eq(syncTasks.id, taskId), eq(syncTasks.userId, userId)));
  if (!task) return null;
  const [run] = await db
    .insert(syncRuns)
    .values({
      id: crypto.randomUUID(),
      taskId,
      userId,
      kind,
      status: "queued",
      rangeFrom: range?.from ?? null,
      rangeTo: range?.to ?? null,
      createdAt: Date.now(),
    })
    .returning();
  return run!;
}

/** Runs a queued run: the query's rows replace the tab's contents. */
export async function executeRun(runId: string): Promise<void> {
  const [run] = await db.select().from(syncRuns).where(eq(syncRuns.id, runId));
  if (!run || run.status !== "queued") return;
  const started = Date.now();
  await db.update(syncRuns).set({ status: "running", startedAt: started }).where(eq(syncRuns.id, runId));
  try {
    const [task] = await db
      .select()
      .from(syncTasks)
      .where(and(eq(syncTasks.id, run.taskId), eq(syncTasks.userId, run.userId)));
    if (!task) throw new SourceError("The sync was deleted.");
    const query = await getSavedQuery(run.userId, task.queryId);
    if (!query) throw new SourceError("The saved query was deleted.");
    const spec =
      run.rangeFrom && run.rangeTo
        ? { ...query, datePreset: null, dateFrom: run.rangeFrom, dateTo: run.rangeTo }
        : query;
    const who = { background: true as const, userId: run.userId };
    const result = await runQuery(run.userId, who, spec, { refresh: true });
    if (result.errors.length) {
      throw new SourceError(result.errors.map((e) => e.message).join(" "));
    }
    const values = [
      result.columns,
      ...result.rows.map((row) => result.columns.map((c) => row[c] ?? "")),
    ];
    await writeTab(run.userId, task.spreadsheetId, task.tab, values);
    await db
      .update(syncRuns)
      .set({ status: "succeeded", rowCount: result.rows.length, finishedAt: Date.now() })
      .where(eq(syncRuns.id, runId));
  } catch (error) {
    const message =
      error instanceof SourceError || (error instanceof Error && error.name === "QueryError")
        ? error.message
        : error instanceof Error
          ? error.message
          : "The run failed.";
    await db
      .update(syncRuns)
      .set({ status: "failed", error: message.slice(0, 1000), finishedAt: Date.now() })
      .where(eq(syncRuns.id, runId));
  }
}

async function writeTab(userId: string, spreadsheetId: string, tab: string, values: unknown[][]) {
  const who = { background: true as const, userId };
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const sheet = await callProvider<{ sheets?: { properties: { title: string } }[] }>(
    SHEETS,
    who,
    `${base}?fields=${encodeURIComponent("sheets.properties.title")}`,
  );
  if (!sheet.sheets?.some((s) => s.properties.title === tab)) {
    await callProvider(SHEETS, who, `${base}:batchUpdate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab } } }] }),
    });
  }
  const range = encodeURIComponent(`'${tab.replaceAll("'", "''")}'`);
  await callProvider(SHEETS, who, `${base}/values/${range}:clear`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const start = encodeURIComponent(`'${tab.replaceAll("'", "''")}'!A1`);
  await callProvider(SHEETS, who, `${base}/values/${start}?valueInputOption=RAW`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ range: `'${tab.replaceAll("'", "''")}'!A1`, majorDimension: "ROWS", values }),
  });
}

/** The minute cron: claims each due, active task, then runs it. */
export async function runDueSyncs(now = Date.now()): Promise<void> {
  await db
    .update(syncRuns)
    .set({ status: "failed", error: "The run stopped before it finished.", finishedAt: now })
    .where(and(eq(syncRuns.status, "running"), lt(syncRuns.startedAt, now - STALE_RUN_MS)));
  const due = await db
    .select()
    .from(syncTasks)
    .where(and(eq(syncTasks.active, true), lte(syncTasks.nextRunAt, now)))
    .limit(20);
  for (const task of due) {
    const claimed = await db
      .update(syncTasks)
      .set({ nextRunAt: nextRunAfter(task.schedule, now) })
      .where(and(eq(syncTasks.id, task.id), eq(syncTasks.nextRunAt, task.nextRunAt)))
      .returning({ id: syncTasks.id });
    if (!claimed.length) continue;
    const run = await queueRun(task.userId, task.id, "scheduled");
    if (run) await executeRun(run.id);
  }
}
