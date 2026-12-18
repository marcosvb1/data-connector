import tanstackEntry from "@tanstack/react-start/server-entry";
import { everyApp } from "@every-app/sdk/server";
import { tools } from "./tools";
import { FORM_RESPONSE_EVENT, receiveFormResponse } from "./server/forms";
import { runDueSyncs } from "./server/syncs";

// everyApp() verifies the identity the Gateway sent before any request reaches
// the app (a request from anywhere else is a 401), and serves the tools.
const app = everyApp<Env>(async (request) => tanstackEntry.fetch(request), {
  tools,
  // Responses from the Form Builder app become the "forms" source. Only the
  // Gateway's event bus reaches this, for this app's own organization.
  events: {
    on: {
      [FORM_RESPONSE_EVENT]: async (event) => {
        await receiveFormResponse(event.data);
      },
    },
  },
});

export default {
  fetch: app.fetch,
  // The minute cron (cloudflare.config.ts): runs the sync tasks that are due.
  scheduled(_controller: ScheduledController, _env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runDueSyncs());
  },
} satisfies ExportedHandler<Env>;
