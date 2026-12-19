import { defineConfig } from "cf/config";
import { everyAppWorker } from "@every-app/sdk/cloudflare";
import * as entrypoint from "./src/entry.worker.ts" with { type: "cf-worker" };
import manifest from "./everyapp.config.ts";

// The Worker is built from everyapp.config.ts: its bindings, its identity
// keys, its name. Nothing the Worker imports may be imported here: in dev the
// Cloudflare Vite plugin hides this file's imports from the Worker.
export default defineConfig((ctx) => ({
  // The minute cron runs the sync tasks that are due (src/server/syncs.ts).
  // global_fetch_strictly_public: a fetch() to another app on the same zone
  // (OpenAnalytics, the CRM collector) goes through the Gateway, not to the
  // zone's origin (522).
  worker: everyAppWorker({ manifest, entrypoint, ctx, crons: ["* * * * *"], compatibilityFlags: ["global_fetch_strictly_public"] }),
}));
