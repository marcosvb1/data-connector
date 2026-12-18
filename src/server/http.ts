// Form responses on to any system that takes an HTTP request: each new
// response is POSTed as JSON to the destination's URL, signed with its
// secret (x-signature-sha256: hex HMAC-SHA256 of the body), so the receiver
// can tell it came from here.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { httpDestinations } from "@/db/schema";
import { ALL_FORMS, type CrmResponse } from "@/server/crm";

const TIMEOUT_MS = 10_000;

export type HttpDestination = typeof httpDestinations.$inferSelect;

export const httpDestinationInput = z
  .object({
    formId: z.string().trim().min(1).max(100),
    url: z
      .string()
      .trim()
      .max(2000)
      .url("Enter the address to send to")
      .refine(
        (value) => value.startsWith("https://"),
        "The address starts with https://",
      ),
    active: z.boolean(),
  })
  .strict();

function newSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function listHttpDestinations(userId: string) {
  return db
    .select()
    .from(httpDestinations)
    .where(eq(httpDestinations.userId, userId))
    .orderBy(asc(httpDestinations.createdAt));
}

/** One destination per form: saving a form's again keeps its secret. */
export async function saveHttpDestination(
  userId: string,
  input: z.infer<typeof httpDestinationInput>,
  now = Date.now(),
) {
  const [saved] = await db
    .insert(httpDestinations)
    .values({
      id: crypto.randomUUID(),
      userId,
      ...input,
      secret: newSecret(),
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: [httpDestinations.userId, httpDestinations.formId],
      set: { url: input.url, active: input.active, lastError: null },
    })
    .returning();
  return saved;
}

export async function deleteHttpDestination(userId: string, id: string) {
  const gone = await db
    .delete(httpDestinations)
    .where(
      and(eq(httpDestinations.id, id), eq(httpDestinations.userId, userId)),
    )
    .returning({ id: httpDestinations.id });
  return gone.length > 0;
}

/** Hex HMAC-SHA256 of the body. */
export async function sign(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body),
  );
  return Array.from(new Uint8Array(mac), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** What the receiver gets: the response with its answers by question. */
export function httpBody(
  response: CrmResponse & { score?: number; ending?: string },
) {
  return {
    event: "form.response",
    form: { id: response.formId, title: response.formTitle },
    response: {
      id: response.responseId,
      submitted_at: response.submittedAt,
      email: response.email || null,
      name: response.name || null,
      score: response.score ?? 0,
      ending: response.ending || null,
      answers: Object.fromEntries(response.answers),
      tracking: Object.fromEntries(response.hidden),
    },
  };
}

/**
 * Sends one response to its destination, if there is an active one, and
 * keeps the outcome on it. Never throws: the response is already stored.
 */
export async function forwardToHttp(
  userId: string,
  response: CrmResponse & { score?: number; ending?: string },
  send: typeof fetch = fetch,
  now = Date.now(),
): Promise<"sent" | "failed" | "none"> {
  const found = await db
    .select()
    .from(httpDestinations)
    .where(
      and(
        eq(httpDestinations.userId, userId),
        inArray(httpDestinations.formId, [response.formId, ALL_FORMS]),
      ),
    );
  const destination =
    found.find((d) => d.formId === response.formId) ??
    found.find((d) => d.formId === ALL_FORMS) ??
    null;
  if (!destination?.active) return "none";
  const body = JSON.stringify(httpBody(response));
  let error: string | null = null;
  try {
    const answer = await send(destination.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "DataConnector/1.0 (Form Builder responses)",
        "x-signature-sha256": await sign(destination.secret, body),
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (answer.status < 200 || answer.status >= 300)
      error = `The address answered ${answer.status}.`;
  } catch (cause) {
    error =
      cause instanceof Error
        ? `Couldn't reach the address: ${cause.message}`
        : "Couldn't reach the address.";
  }
  await db
    .update(httpDestinations)
    .set(
      error
        ? {
            failed: sql`${httpDestinations.failed} + 1`,
            lastError: error.slice(0, 300),
          }
        : {
            sent: sql`${httpDestinations.sent} + 1`,
            lastSentAt: now,
            lastError: null,
          },
    )
    .where(eq(httpDestinations.id, destination.id));
  if (error)
    console.warn("[http] a form response wasn't sent", {
      formId: response.formId,
      error,
    });
  return error ? "failed" : "sent";
}
