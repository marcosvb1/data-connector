// The "forms" source: responses from the Form Builder app. Every response
// there is emitted as the Gateway event `app.form-builder.response.submitted`
// (form-builder's src/server/connector.ts), this app subscribes to it
// (everyapp.config.ts) and keeps it here under the form's owner. From then
// on it is a source like the others: queried, synced to Sheets, asked about.
import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { accounts, formResponses } from "@/db/schema";
import { forwardToCrm } from "@/server/crm";
import { forwardToHttp } from "@/server/http";
import type { Row } from "@/server/providers";

export const FORM_RESPONSE_EVENT = "app.form-builder.response.submitted";

const pairs = z.array(z.tuple([z.string(), z.string()])).max(500).default([]);

const formResponseEvent = z.object({
  form_id: z.string().min(1).max(100),
  form_title: z.string().max(500),
  owner_id: z.string().min(1).max(200),
  response_id: z.string().min(1).max(100),
  submitted_at: z.string().datetime({ offset: true }),
  score: z.number().int().default(0),
  ending: z.string().max(500).default(""),
  email: z.string().max(320).default(""),
  name: z.string().max(300).default(""),
  answers: pairs,
  hidden: pairs,
});


/**
 * Keeps one response, and the form as an account of its owner. Events can
 * arrive twice and out of order: the response id makes the second a no-op,
 * and the form's title follows the newest response.
 */
export async function receiveFormResponse(raw: unknown, now = Date.now()): Promise<boolean> {
  const parsed = formResponseEvent.safeParse(raw);
  if (!parsed.success) {
    console.warn("[forms] an event that isn't a form response was skipped");
    return false;
  }
  const event = parsed.data;
  const submittedAt = new Date(event.submitted_at).toISOString();
  const inserted = await db
    .insert(formResponses)
    .values({
      id: event.response_id,
      userId: event.owner_id,
      formId: event.form_id,
      formTitle: event.form_title,
      submittedAt,
      date: submittedAt.slice(0, 10),
      email: event.email,
      name: event.name,
      score: event.score,
      ending: event.ending,
      answers: JSON.stringify(event.answers),
      hidden: JSON.stringify(event.hidden),
      receivedAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: formResponses.id });
  await db
    .insert(accounts)
    .values({
      id: crypto.randomUUID(),
      userId: event.owner_id,
      source: "forms",
      externalId: event.form_id,
      name: event.form_title || "Formulário",
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: [accounts.userId, accounts.source, accounts.externalId],
      set: { name: event.form_title || "Formulário" },
    });
  if (inserted.length === 0) return false;
  // A new response goes on to the CRM and the HTTP destination, when the
  // owner set them up. A
  // redelivered event was already sent the first time.
  const response = {
    formId: event.form_id,
    formTitle: event.form_title,
    responseId: event.response_id,
    submittedAt,
    email: event.email,
    name: event.name,
    answers: event.answers,
    hidden: event.hidden,
  };
  await Promise.all([
    forwardToCrm(event.owner_id, response),
    forwardToHttp(event.owner_id, { ...response, score: event.score, ending: event.ending }),
  ]);
  return true;
}

/** The forms a member has responses from, to add back one they removed. */
export async function listResponseForms(userId: string) {
  return db
    .select({
      externalId: formResponses.formId,
      name: sql<string>`max(${formResponses.formTitle})`,
    })
    .from(formResponses)
    .where(eq(formResponses.userId, userId))
    .groupBy(formResponses.formId)
    .orderBy(asc(sql`max(${formResponses.formTitle})`));
}

const MAX_ROWS = 50_000;

/** One row per response in the range, with the fields asked for. */
export async function fetchFormRows(
  userId: string,
  formId: string,
  fields: string[],
  range: { from: string; to: string },
): Promise<Row[]> {
  const found = await db
    .select()
    .from(formResponses)
    .where(
      and(
        eq(formResponses.userId, userId),
        eq(formResponses.formId, formId),
        gte(formResponses.date, range.from),
        lte(formResponses.date, range.to),
      ),
    )
    .orderBy(asc(formResponses.submittedAt))
    .limit(MAX_ROWS);
  return found.map((r) => {
    const all: Row = {
      date: r.date,
      response_id: r.id,
      submitted_at: r.submittedAt,
      email: r.email,
      name: r.name,
      ending: r.ending,
      answers: (JSON.parse(r.answers) as [string, string][])
        .map(([question, answer]) => `${question}: ${answer}`)
        .join("\n"),
      responses: 1,
      score: r.score,
    };
    return Object.fromEntries(fields.filter((f) => f in all).map((f) => [f, all[f]]));
  });
}
