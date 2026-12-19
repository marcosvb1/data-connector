import { defineEveryApp } from "@every-app/sdk";

// defineEveryApp types the manifest. The Gateway keeps it; the Worker gets
// the bindings it lists (env.DB), never the file.
export default defineEveryApp({
  id: "data-connector",
  name: "Data Connector",
  description:
    "Pulls analytics, search, payment and store data into one table you can preview, query over HTTP, sync to Google Sheets and ask an AI about.",
  icon: "/icon.svg",
  access: "everyone",
  resources: {
    d1: ["DB"],
  },
  // Other apps' Workers read OpenAnalytics here (src/server/openanalytics.ts):
  // the route checks their x-read-key itself.
  public: [{ path: "/api/openanalytics/**", methods: ["GET"] }],
  // The Form Builder app emits each response; they become the "forms" source
  // (src/server/forms.ts). A pattern can't name an app id with a hyphen, so
  // this takes every app event and the Worker keeps only
  // app.form-builder.response.submitted (src/entry.worker.ts).
  events: {
    subscribe: ["app.*"],
    why: "Keeps each Form Builder response as the Formulários source, to query, sync to Sheets and send on.",
  },
  // Each source is optional: the app opens without any, and a source that
  // isn't set up shows its state on the Sources page.
  capabilities: {
    // Bundled in .everyapp/providers/google-data.json: one Google
    // connection per member for both the sources and the syncs.
    "google-data": {
      scopes: ["analytics.readonly", "webmasters.readonly", "spreadsheets", "drive.metadata.readonly"],
      why: "Reads your Analytics properties and Search Console sites, lists your spreadsheets and writes sync results into them, with the Google account you connect.",
      docs: "https://console.cloud.google.com/apis/credentials",
    },
    stripe: {
      access: "read",
      why: "Reads the organization's Stripe account and its charges.",
      docs: "https://dashboard.stripe.com/apikeys",
    },
    shopify: {
      access: "write",
      why: "Reads the store's orders. Shopify's Admin API takes every query as a POST, which needs write access; the app sends no changes.",
      docs: "https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/generate-app-access-tokens-admin",
    },
  },
  features: {
    openanalytics: {
      name: "OpenAnalytics for the other apps",
      why: "The Form Builder and Open Links read OpenAnalytics' numbers through here: apps can't call one another directly.",
      secrets: [
        {
          name: "GATEWAY_TOKEN",
          how: "A personal access token (Settings → Access tokens), read only, bound to the analytics app.",
        },
        {
          name: "READ_API_KEY",
          how: "A random key; the apps that read put the same value in their OPENANALYTICS_READ_KEY.",
        },
      ],
    },
    google: {
      name: "Google Analytics, Search Console and Sheets",
      why: "Adds GA4 properties and Search Console sites as sources, and syncs queries to Google Sheets.",
      steps: [
        "Create a Web application OAuth client at https://console.cloud.google.com/apis/credentials with the Google Analytics Admin, Google Analytics Data, Search Console, Google Sheets and Google Drive APIs enabled.",
        "Redirect URI: {gatewayUrl}/connect/google-data/callback.",
        "Set its ID and secret on the Gateway: `everyapp provider update google-data`.",
      ],
      capabilities: ["google-data"],
    },
    stripe: {
      name: "Stripe",
      why: "Adds the Stripe account as a source.",
      steps: ["Create a restricted read-only key at https://dashboard.stripe.com/apikeys and run `everyapp provider add stripe`."],
      capabilities: ["stripe"],
    },
    shopify: {
      name: "Shopify",
      why: "Adds the store as a source.",
      steps: ["Create an Admin API token with read_orders in the store's admin and run `everyapp provider add shopify`."],
      capabilities: ["shopify"],
    },
  },
});
