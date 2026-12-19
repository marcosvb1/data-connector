import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";
import { z } from "zod";
import * as crm from "@/server/crm";
import { listResponseForms } from "@/server/forms";

/** The CRM's address on this Gateway: crm.<the host this app is on, less its first label>. */
function suggestedCrmUrl() {
  const host = new URL(getRequest().url).hostname;
  const [, ...rest] = host.split(".");
  return rest.length >= 2 ? `https://crm.${rest.join(".")}` : "";
}

export const getCrmPage = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(async ({ context: { user } }) => ({
    destinations: await crm.listCrmDestinations(user.id),
    forms: await listResponseForms(user.id),
    suggestedCrmUrl: suggestedCrmUrl(),
  }));

export const saveCrmDestinationFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => crm.crmDestinationInput.parse(data))
  .handler(async ({ data, context: { user } }) => {
    const saved = await crm.saveCrmDestination(user.id, data);
    return { id: saved.id };
  });

export const deleteCrmDestinationFn = createServerFn({ method: "POST" })
  .middleware([ensureUserMiddleware])
  .validator((data: unknown) => z.object({ id: z.string().min(1) }).parse(data))
  .handler(async ({ data, context: { user } }) => ({
    deleted: await crm.deleteCrmDestination(user.id, data.id),
  }));
