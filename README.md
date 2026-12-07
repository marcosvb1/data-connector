# Data Connector

Pulls your Google Analytics 4, Search Console, Stripe and Shopify data into one table. Preview it, fetch it over HTTP, sync it to Google Sheets on a schedule, or ask an AI chat about it.

Inspired by https://windsor.ai

Built with [oss.new](https://oss.new) for [EveryApp](https://github.com/every-app/every-app).

## Features

- Add accounts from Google Analytics 4, Search Console, Stripe and Shopify, and remove them.
- Pick a source, fields, dates and accounts, preview the rows, and save the query.
- Fetch any query as JSON or CSV from `/api/data/<source>` with a Gateway personal access token.
- Sync a saved query into a Google Sheets tab daily or hourly, run it now or backfill a date range.
- Let an AI chat list your sources, accounts and fields and query your data through the Gateway's MCP address.

Left out: accounts and sign-in, which your Gateway handles; connectors beyond these four sources; warehouse and BI-native destinations; write actions on source platforms; templates, plans and billing.

## Setup

```sh
pnpm install
pnpm dev          # run locally
pnpm test         # unit tests
pnpm run deploy   # deploy behind your Gateway
```

Or install the release with `pnpm everyapp install <repository url>`. The app has no secrets or settings of its own. Each source is optional and set up on the Gateway:

- **Google (Analytics, Search Console, Sheets)**: the app bundles the `google-data` provider. Create a Web application OAuth client in Google Cloud with the Analytics Admin, Analytics Data, Search Console, Sheets and Drive APIs enabled, register `<gateway>/connect/google-data/callback` as its redirect URI, and set `GOOGLE_DATA_CLIENT_ID` and `GOOGLE_DATA_CLIENT_SECRET` with `everyapp provider update google-data`. Each member then connects their own Google account from the app.
- **Stripe**: `everyapp provider add stripe` with a read-only restricted key.
- **Shopify**: `everyapp provider add shopify` with the store's Admin API token (`read_orders`) and host.

## Limitations

- Shopify calls go to the Gateway's proxy directly, because the pinned SDK's `integrationFetch()` refuses Shopify's host-setting entry when deployed.
- Previews and API answers are cached for 6 hours per member and query; add `refresh=true` or press Refresh for fresh rows.
- A sync replaces the whole tab on every run.
- The checks run against a local stand-in for the Gateway's provider proxy; real Google, Stripe and Shopify calls and a real deployment were not exercised.
