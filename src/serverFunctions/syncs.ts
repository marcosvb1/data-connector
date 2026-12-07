import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { waitUntil } from "cloudflare:workers";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";
import { z } from "zod";
import { SourceError, connectLink, providerState } from "@/server/gateway";
import { listSavedQueries } from "@/server/savedQueries";
import * as syncs from "@/server/syncs";

async function sheetsAccess() {
  const state = await providerState(syncs.SHEETS, undefined, syncs.SHEETS_SCOPES);
  return {
    state,
    connectUrl:
      state === "connect"
        ? connectLink(syncs.SHEETS, new URL("/syncs", getRequest().url).href)
        : null,
  };
}

export const getSyncsPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(async ({ context: { user } }) => ({
    sheets: await sheetsAccess(),
    tasks: await syncs.listTasks(user.id),
    savedQueries: (await listSavedQueries(user.id)).map((q) => ({ id: q.id, name: q.name })),
  }));

export const getSpreadsheets = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .handler(async ({ context: { user } }) => {
    try {
      return { files: await syncs.listSpreadsheets(user.id), error: null };
    } catch (error) {
      if (error instanceof SourceError) return { files: [], error: error.message };
      throw error;
    }
  });

export const createTaskFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => syncs.createTaskInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    const task = await syncs.createTask(user.id, data);
    if (!task) throw new Error("That saved query no longer exists.");
    return { id: task.id };
  });

export const getTaskPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data, context: { user } }) => ({
    found: await syncs.getTask(user.id, data.id),
    sheets: await sheetsAccess(),
  }));

export const updateTaskFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => syncs.updateTaskInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    const task = await syncs.updateTask(user.id, data);
    if (!task) throw new Error("That sync no longer exists.");
    return { ok: true };
  });

export const deleteTaskFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => z.object({ id: z.string() }).strict().parse(data))
  .handler(async ({ data, context: { user } }) => ({
    deleted: await syncs.deleteTask(user.id, data.id),
  }));

export const startRunFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => syncs.startRunInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    const run = await syncs.queueRun(
      user.id,
      data.id,
      data.backfill ? "backfill" : "manual",
      data.backfill,
    );
    if (!run) throw new Error("That sync no longer exists.");
    waitUntil(syncs.executeRun(run.id));
    return { id: run.id };
  });
