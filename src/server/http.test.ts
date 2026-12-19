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

const http = await import("./http");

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
  responseId: "resp-1",
  submittedAt: "2026-12-10T12:00:00.000Z",
  email: "",
  name: "Ana",
  answers: [["Seu WhatsApp", "79991234567"]] as [string, string][],
  hidden: [["utm_source", "instagram"]] as [string, string][],
};

describe("HTTP destination", () => {
  it("refuses an address that isn't https", () => {
    expect(
      http.httpDestinationInput.safeParse({
        formId: "*",
        url: "http://x.com/h",
        active: true,
      }).success,
    ).toBe(false);
  });

  it("POSTs the response signed, to the owner's destination only", async () => {
    const saved = await http.saveHttpDestination("alice", {
      formId: "*",
      url: "https://hook.example.com/x",
      active: true,
    });
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;

    expect(await http.forwardToHttp("bob", response, ok)).toBe("none");
    expect(await http.forwardToHttp("alice", response, ok)).toBe("sent");
    const body = calls[0].init.body as string;
    expect(JSON.parse(body)).toMatchObject({
      event: "form.response",
      form: { id: "form-1" },
      response: {
        id: "resp-1",
        answers: { "Seu WhatsApp": "79991234567" },
        tracking: { utm_source: "instagram" },
      },
    });
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers["x-signature-sha256"]).toBe(
      await http.sign(saved.secret, body),
    );

    const down = (async () =>
      new Response("no", { status: 500 })) as unknown as typeof fetch;
    expect(await http.forwardToHttp("alice", response, down)).toBe("failed");
    const [row] = await http.listHttpDestinations("alice");
    expect(row).toMatchObject({ sent: 1, failed: 1 });
  });
});
