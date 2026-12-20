import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

const testDb = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/db", () => ({
  get db() {
    return testDb.current;
  },
}));

const crm = await import("./crm");

beforeAll(async () => {
  const db = drizzle(createClient({ url: ":memory:" }), { schema });
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
  });
  testDb.current = db;
});

const response = {
  formId: "form-1",
  formTitle: "Contato",
  responseId: "0b9c-resp",
  submittedAt: "2026-12-10T12:00:00.000Z",
  email: "ana@x.com",
  name: "Ana",
  answers: [["Qual seu curso?", "Medicina"]] as [string, string][],
  hidden: [["utm_source", "instagram"], ["utm_campaign", "dez"]] as [string, string][],
};

const input = {
  formId: "*",
  crmUrl: "https://crm.apps.example.com/settings",
  siteId: "cmp_0123456789abcdef",
  pageHost: "https://forms.example.com/x",
  active: true,
};

describe("CRM destination", () => {
  it("cleans what the member typed", () => {
    const parsed = crm.crmDestinationInput.parse(input);
    expect(parsed.crmUrl).toBe("https://crm.apps.example.com");
    expect(parsed.pageHost).toBe("forms.example.com");
    expect(crm.crmDestinationInput.safeParse({ ...input, siteId: "abc" }).success).toBe(false);
    expect(crm.crmDestinationInput.safeParse({ ...input, crmUrl: "http://crm.x.com" }).success).toBe(false);
  });

  it("builds the form_submit the CRM's collector takes", () => {
    const batch = crm.crmBatch(response, { siteId: "cmp_0123456789abcdef", pageHost: "forms.example.com" });
    expect(batch.siteId).toBe("cmp_0123456789abcdef");
    expect(batch.visitorId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    const [event] = batch.events;
    expect(event).toMatchObject({
      type: "form_submit",
      host: "forms.example.com",
      path: "/f/form-1",
      label: "Contato",
      fields: { email: "ana@x.com", name: "Ana", "Qual seu curso?": "Medicina", utm_source: "instagram" },
      touch: { source: "instagram", campaign: "dez" },
    });
  });

  it("sends a response to the owner's destination only, and records the outcome", async () => {
    await crm.saveCrmDestination("alice", crm.crmDestinationInput.parse(input));
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    expect(await crm.forwardToCrm("bob", response, ok)).toBe("none");
    expect(await crm.forwardToCrm("alice", response, ok)).toBe("sent");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://crm.apps.example.com/t/e");
    expect((calls[0].init.headers as Record<string, string>).origin).toBe("https://forms.example.com");

    const signIn = (async () => new Response("login", { status: 302 })) as unknown as typeof fetch;
    expect(await crm.forwardToCrm("alice", response, signIn)).toBe("failed");
    const [saved] = await crm.listCrmDestinations("alice");
    expect(saved).toMatchObject({ sent: 1, failed: 1 });
    expect(saved.lastError).toContain("302");
  });

  it("a form's own destination wins over the one for every form", async () => {
    await crm.saveCrmDestination("alice", { ...crm.crmDestinationInput.parse(input), formId: "form-1", active: false });
    const never = (async () => {
      throw new Error("should not send");
    }) as unknown as typeof fetch;
    expect(await crm.forwardToCrm("alice", response, never)).toBe("none");
  });
});
