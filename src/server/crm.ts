// Form responses on to the OpenCRM, through the CRM's own form collector:
// POST <crm>/t/e with one `form_submit` event, the same thing its website
// tracker sends when a visitor fills a form. The CRM files the person by
// email (a new contact, or the one it has), keeps the answers and the UTM
// touch, and shows the submission on the contact's Website activity.
//
// The collector is the CRM's public route and needs no token. What it does
// check: the site id is live, there is an Origin, and the event's host is on
// the CRM's domain list when the list is on. So a destination names the CRM,
// its site id and the host the CRM should see.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { crmDestinations } from "@/db/schema";

export const ALL_FORMS = "*";
const COLLECTOR_PATH = "/t/e";
/** The CRM keeps 40 fields of a form; name and email take two. */
const MAX_ANSWERS = 38;
const MAX_VALUE = 512;

export type CrmDestination = typeof crmDestinations.$inferSelect;

/** A response as the CRM needs it (src/server/forms.ts keeps the rest). */
export type CrmResponse = {
  formId: string;
  formTitle: string;
  responseId: string;
  submittedAt: string;
  email: string;
  name: string;
  answers: [string, string][];
  hidden: [string, string][];
};

const host = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
  .pipe(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Enter a domain, like forms.example.com"));

export const crmDestinationInput = z
  .object({
    formId: z.string().trim().min(1).max(100),
    crmUrl: z
      .string()
      .trim()
      .url("Enter the CRM's address")
      .refine((value) => value.startsWith("https://"), "The CRM's address starts with https://")
      .transform((value) => new URL(value).origin),
    siteId: z
      .string()
      .trim()
      .regex(/^cmp_[0-9a-f]{16}$/, "The site id looks like cmp_ and 16 letters and numbers"),
    pageHost: host,
    active: z.boolean(),
  })
  .strict();

export type CrmDestinationInput = z.infer<typeof crmDestinationInput>;

export async function listCrmDestinations(userId: string) {
  return db
    .select()
    .from(crmDestinations)
    .where(eq(crmDestinations.userId, userId))
    .orderBy(asc(crmDestinations.createdAt));
}

/** One destination per form: saving a form's again replaces its settings. */
export async function saveCrmDestination(userId: string, input: CrmDestinationInput, now = Date.now()) {
  const [saved] = await db
    .insert(crmDestinations)
    .values({ id: crypto.randomUUID(), userId, ...input, createdAt: now })
    .onConflictDoUpdate({
      target: [crmDestinations.userId, crmDestinations.formId],
      set: {
        crmUrl: input.crmUrl,
        siteId: input.siteId,
        pageHost: input.pageHost,
        active: input.active,
        lastError: null,
      },
    })
    .returning();
  return saved;
}

export async function deleteCrmDestination(userId: string, id: string) {
  const gone = await db
    .delete(crmDestinations)
    .where(and(eq(crmDestinations.id, id), eq(crmDestinations.userId, userId)))
    .returning({ id: crmDestinations.id });
  return gone.length > 0;
}

/** The destination a form's responses go to: its own, else the "*" one. */
async function destinationFor(userId: string, formId: string) {
  const found = await db
    .select()
    .from(crmDestinations)
    .where(
      and(
        eq(crmDestinations.userId, userId),
        inArray(crmDestinations.formId, [formId, ALL_FORMS]),
      ),
    );
  return found.find((d) => d.formId === formId) ?? found.find((d) => d.formId === ALL_FORMS) ?? null;
}

function cut(value: string) {
  return value.length > MAX_VALUE ? value.slice(0, MAX_VALUE) : value;
}

/** The touch the CRM reads campaigns from: the link's utm_* fields and the form's page. */
function touchFrom(hidden: [string, string][]) {
  const utm = Object.fromEntries(
    hidden
      .filter(([key]) => key.toLowerCase().startsWith("utm_"))
      .map(([key, value]) => [key.toLowerCase().slice(4), value]),
  );
  const page = Object.fromEntries(hidden);
  const touch = {
    source: utm.source,
    medium: utm.medium,
    campaign: utm.campaign,
    term: utm.term,
    content: utm.content,
    // The Form Builder keeps the page as `url` (older responses: landing_page
    // and referrer); the visit itself is OpenAnalytics' to measure.
    referrer: page.referrer,
    landing: page.url ?? page.landing_page,
  };
  return Object.values(touch).some(Boolean) ? touch : undefined;
}

/** The collector's body for one response: one form_submit event. */
export function crmBatch(response: CrmResponse, destination: Pick<CrmDestination, "siteId" | "pageHost">) {
  const fields: Record<string, string> = {};
  if (response.email) fields.email = response.email;
  if (response.name) fields.name = response.name;
  for (const [question, answer] of [...response.answers, ...response.hidden].slice(0, MAX_ANSWERS)) {
    const key = cut(question.trim()).slice(0, 64) || "answer";
    if (!(key in fields)) fields[key] = cut(answer);
  }
  const touch = touchFrom(response.hidden);
  return {
    siteId: destination.siteId,
    // One visitor per response: the CRM ties the visitor to the person it files.
    visitorId: `fb_${response.responseId.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 64),
    events: [
      {
        type: "form_submit" as const,
        host: destination.pageHost,
        path: `/f/${encodeURIComponent(response.formId)}`,
        label: response.formTitle.slice(0, 80),
        at: Date.parse(response.submittedAt),
        fields,
        ...(touch ? { touch, firstTouch: touch } : {}),
      },
    ],
  };
}

/**
 * Sends one response to its destination, if there is an active one, and
 * keeps the outcome on it. Never throws: the response is already stored.
 */
export async function forwardToCrm(
  userId: string,
  response: CrmResponse,
  send: typeof fetch = fetch,
  now = Date.now(),
): Promise<"sent" | "failed" | "none"> {
  const destination = await destinationFor(userId, response.formId);
  if (!destination?.active) return "none";
  let error: string | null = null;
  try {
    const answer = await send(`${destination.crmUrl}${COLLECTOR_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        origin: `https://${destination.pageHost}`,
        "user-agent": "DataConnector/1.0 (Form Builder responses)",
      },
      body: JSON.stringify(crmBatch(response, destination)),
      redirect: "manual",
    });
    if (answer.status !== 204) {
      // Anything but the collector's 204 is a sign-in page, a block or a
      // wrong address: the CRM never saw the response.
      error = `The CRM answered ${answer.status}. Check the address and that /t/e is public.`;
    }
  } catch (cause) {
    error = cause instanceof Error ? `Couldn't reach the CRM: ${cause.message}` : "Couldn't reach the CRM.";
  }
  await db
    .update(crmDestinations)
    .set(
      error
        ? { failed: sql`${crmDestinations.failed} + 1`, lastError: error.slice(0, 300) }
        : { sent: sql`${crmDestinations.sent} + 1`, lastSentAt: now, lastError: null },
    )
    .where(eq(crmDestinations.id, destination.id));
  if (error) console.warn("[crm] a form response wasn't sent", { formId: response.formId, error });
  return error ? "failed" : "sent";
}
