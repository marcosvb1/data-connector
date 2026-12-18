import { createServerFn } from "@tanstack/react-start";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";
import { z } from "zod";
import { listResponseForms } from "@/server/forms";
import * as http from "@/server/http";

export const getHttpPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(async ({ context: { user } }) => ({
    destinations: await http.listHttpDestinations(user.id),
    forms: await listResponseForms(user.id),
  }));

export const saveHttpDestinationFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => http.httpDestinationInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    const saved = await http.saveHttpDestination(user.id, data);
    return { id: saved.id };
  });

export const deleteHttpDestinationFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => z.object({ id: z.string().min(1) }).parse(data))
  .handler(async ({ data, context: { user } }) => ({
    deleted: await http.deleteHttpDestination(user.id, data.id),
  }));
