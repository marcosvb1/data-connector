import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

// An in-memory SQLite with the app's migrations stands in for D1.
const testDb = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/db", () => ({
  get db() {
    return testDb.current;
  },
}));

const accounts = await import("./accounts");

beforeAll(async () => {
  const db = drizzle(createClient({ url: ":memory:" }), { schema });
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
  });
  testDb.current = db;
});

describe("account brands", () => {
  it("guesses the brand from a domain or a brand's name", () => {
    expect(accounts.guessBrand("sc-domain:passeimed.com.br", "passeimed.com.br")).toBe("passeimed");
    expect(accounts.guessBrand("https://www.passeicursos.com.br/", "Passei")).toBe("passei");
    expect(accounts.guessBrand("470520359", "PasseiMed")).toBe("passeimed");
    expect(accounts.guessBrand("123", "Sessão da Aprovação")).toBe("sessao-aprovacao");
    expect(accounts.guessBrand("123", "Some other site")).toBeNull();
    expect(accounts.guessBrand("notpasseimed.com.br", "x")).toBeNull();
  });

  it("is a label: filters the list, only the owner sets it", async () => {
    await accounts.addAccounts("ana", "ga4", [
      { externalId: "1", name: "PasseiMed" },
      { externalId: "2", name: "Unknown" },
    ]);
    const all = await accounts.listAccounts("ana");
    const med = all.find((a) => a.externalId === "1")!;
    const other = all.find((a) => a.externalId === "2")!;
    expect(med.brandId).toBe("passeimed");
    expect(other.brandId).toBeNull();
    expect((await accounts.listAccounts("ana", undefined, "passeimed")).map((a) => a.id)).toEqual([med.id]);
    expect((await accounts.listAccounts("ana", undefined, "none")).map((a) => a.id)).toEqual([other.id]);

    expect(await accounts.setAccountBrand("bo", other.id, "mem")).toBe(false);
    expect(await accounts.setAccountBrand("ana", other.id, "mem")).toBe(true);
    expect((await accounts.listAccounts("ana", undefined, "mem")).map((a) => a.id)).toEqual([other.id]);
    expect(await accounts.listAccounts("bo", undefined, "mem")).toEqual([]);
    expect(() => accounts.accountBrandInput.parse({ id: other.id, brand: "nope" })).toThrow();
    await accounts.setAccountBrand("ana", other.id, null);
    expect((await accounts.listAccounts("ana", undefined, "none")).map((a) => a.id)).toEqual([other.id]);
  });
});
