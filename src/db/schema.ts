import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { brandId } from "./columns";

// Every row carries the Gateway's user id (`user.id`) of the member who owns
// it, and every query filters by it. Times are epoch milliseconds.

/** An account a member added from a source: a GA4 property, a site, a store. */
export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    /** Empresa da conta (etiqueta da lista do design system); nula = sem empresa. Não muda acesso. */
    brandId: brandId(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("accounts_owner_source_external").on(
      table.userId,
      table.source,
      table.externalId,
    ),
  ],
);

export const savedQueries = sqliteTable(
  "saved_queries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    source: text("source").notNull(),
    /** JSON array of field keys. */
    fields: text("fields").notNull(),
    datePreset: text("date_preset"),
    dateFrom: text("date_from"),
    dateTo: text("date_to"),
    /** JSON array of account ids (`<source>__<id>` for all sources); empty is every account. */
    accountIds: text("account_ids").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("saved_queries_owner").on(table.userId)],
);

/** Fetched rows per member and query; older than six hours is refetched. */
export const queryCache = sqliteTable("query_cache", {
  key: text("key").primaryKey(),
  userId: text("user_id").notNull(),
  /** JSON: { rows, columns }. */
  payload: text("payload").notNull(),
  fetchedAt: integer("fetched_at").notNull(),
});

export const syncTasks = sqliteTable(
  "sync_tasks",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    queryId: text("query_id").notNull(),
    name: text("name").notNull(),
    spreadsheetId: text("spreadsheet_id").notNull(),
    spreadsheetName: text("spreadsheet_name"),
    tab: text("tab").notNull(),
    schedule: text("schedule", { enum: ["daily", "hourly"] }).notNull(),
    active: integer("active", { mode: "boolean" }).notNull(),
    nextRunAt: integer("next_run_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("sync_tasks_owner").on(table.userId),
    index("sync_tasks_due").on(table.active, table.nextRunAt),
  ],
);

export const syncRuns = sqliteTable(
  "sync_runs",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull(),
    userId: text("user_id").notNull(),
    kind: text("kind", { enum: ["scheduled", "manual", "backfill"] }).notNull(),
    status: text("status", {
      enum: ["queued", "running", "succeeded", "failed"],
    }).notNull(),
    rowCount: integer("row_count"),
    error: text("error"),
    rangeFrom: text("range_from"),
    rangeTo: text("range_to"),
    startedAt: integer("started_at"),
    finishedAt: integer("finished_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("sync_runs_task").on(table.taskId, table.createdAt)],
);

/**
 * Responses from the Form Builder app, kept as the "forms" source. They
 * arrive as Gateway events (src/server/forms.ts), filed under the form's
 * owner, and are read from here, never fetched from the Form Builder.
 */
export const formResponses = sqliteTable(
  "form_responses",
  {
    /** The Form Builder's response id: a redelivered event changes nothing. */
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    formId: text("form_id").notNull(),
    formTitle: text("form_title").notNull(),
    /** ISO time the respondent submitted. */
    submittedAt: text("submitted_at").notNull(),
    /** YYYY-MM-DD of submittedAt (UTC), for date ranges. */
    date: text("date").notNull(),
    email: text("email").notNull().default(""),
    name: text("name").notNull().default(""),
    score: integer("score").notNull().default(0),
    ending: text("ending").notNull().default(""),
    /** JSON array of [question, answer] pairs. */
    answers: text("answers").notNull(),
    /** JSON array of [field, value] pairs from the form's link. */
    hidden: text("hidden").notNull(),
    receivedAt: integer("received_at").notNull(),
  },
  (table) => [index("form_responses_owner").on(table.userId, table.formId, table.date)],
);

/**
 * Where a member's form responses go on to the OpenCRM: its form collector
 * (POST <crm>/t/e), one row per form or "*" for every form of theirs. The
 * collector always answers 204, so `lastStatus` says the POST went out, not
 * that the CRM filed it; the CRM's Website activity shows that.
 */
export const crmDestinations = sqliteTable(
  "crm_destinations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    /** A Form Builder form id, or "*" for every form. */
    formId: text("form_id").notNull(),
    /** The CRM's address, https://crm.<gateway host>. */
    crmUrl: text("crm_url").notNull(),
    /** The CRM's tracking site id (cmp_…), from its Tracking settings. */
    siteId: text("site_id").notNull(),
    /** The page host the CRM sees, which must be on its domain list. */
    pageHost: text("page_host").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    sent: integer("sent").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    lastSentAt: integer("last_sent_at"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [uniqueIndex("crm_destinations_form").on(table.userId, table.formId)],
);

/**
 * Form responses sent on as an HTTP request: a POST with the response as
 * JSON to any https URL, signed with the destination's secret. One row per
 * form, or "*" for every form of the member's.
 */
export const httpDestinations = sqliteTable(
  "http_destinations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    /** A Form Builder form id, or "*" for every form. */
    formId: text("form_id").notNull(),
    url: text("url").notNull(),
    /** HMAC-SHA256 key for the x-signature-sha256 header. */
    secret: text("secret").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    sent: integer("sent").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    lastSentAt: integer("last_sent_at"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [uniqueIndex("http_destinations_form").on(table.userId, table.formId)],
);
