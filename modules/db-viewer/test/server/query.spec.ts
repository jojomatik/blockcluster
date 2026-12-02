import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { getTablePage, listTables } from "../../src/runtime/server/utils/query";

let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE items (name text PRIMARY KEY, size bigint);
    INSERT INTO items VALUES ('b', 9007199254740993), ('a', 1);
    CREATE TABLE secrets (id int);
    CREATE SCHEMA other;
    CREATE TABLE other.things (id int);
  `);
});

afterEach(async () => {
  await db.close();
});

describe("listTables", () => {
  it("lists the tables of the configured schema", async () => {
    expect(await listTables(db)).toEqual(["items", "secrets"]);
    expect(await listTables(db, { schemas: ["other"] })).toEqual(["things"]);
  });

  it("orders schemas as configured and tables by their names", async () => {
    await db.exec(`
      CREATE TABLE other.zebra (id int);
      CREATE TABLE other."Zebra" (id int);
    `);
    expect(await listTables(db, { schemas: ["other", "public"] })).toEqual([
      "Zebra",
      "things",
      "zebra",
      "public.items",
      "public.secrets",
    ]);
  });

  it("lists multiple schemas and restricts whole schemas", async () => {
    const schemas = ["public", "other"];
    expect(await listTables(db, { schemas })).toEqual([
      "items",
      "secrets",
      "other.things",
    ]);
    expect(
      await listTables(db, {
        schemas,
        restrictedTables: ["other.*", "secrets"],
        hideRestricted: true,
      }),
    ).toEqual(["items"]);
    expect(
      await getTablePage(db, "other.things", {
        schemas,
        page: 1,
        itemsPerPage: 5,
      }),
    ).toBeDefined();
    expect(
      await getTablePage(db, "other.things", {
        schemas,
        restrictedTables: ["other.*"],
        hideRestricted: true,
        page: 1,
        itemsPerPage: 5,
      }),
    ).toBeUndefined();
    expect(
      await getTablePage(db, "other.things", {
        schemas,
        restrictedTables: ["other.things"],
        hideRestricted: true,
        page: 1,
        itemsPerPage: 5,
      }),
    ).toBeUndefined();
  });

  it("omits restricted tables only on request", async () => {
    const options = { restrictedTables: ["secrets"] };
    expect(await listTables(db, options)).toContain("secrets");
    expect(await listTables(db, { ...options, hideRestricted: true })).toEqual([
      "items",
    ]);
  });
});

describe("getTablePage", () => {
  it("pages and sorts rows and serializes bigints", async () => {
    const options = {
      itemsPerPage: 1,
      sortBy: "name",
      sortOrder: "desc" as const,
    };
    const first = await getTablePage(db, "items", { ...options, page: 1 });
    expect(first?.total).toBe(2);
    expect(first?.columns).toEqual(["name", "size"]);
    expect(first?.rows).toEqual([{ name: "b", size: "9007199254740993" }]);
    const second = await getTablePage(db, "items", { ...options, page: 2 });
    expect(second?.rows.map((row) => row.name)).toEqual(["a"]);
  });

  it("rejects unknown tables and ignores unknown sort columns", async () => {
    const options = { page: 1, itemsPerPage: 10 };
    expect(
      await getTablePage(db, 'items"; DROP TABLE items; --', options),
    ).toBeUndefined();
    const ignoredSort = await getTablePage(db, "items", {
      ...options,
      sortBy: "nope; DROP TABLE items",
    });
    expect(ignoredSort?.total).toBe(2);
  });

  it("treats restricted tables as non-existent when hidden", async () => {
    const options = {
      page: 1,
      itemsPerPage: 10,
      restrictedTables: ["secrets"],
    };
    expect(await getTablePage(db, "secrets", options)).toBeDefined();
    expect(
      await getTablePage(db, "secrets", { ...options, hideRestricted: true }),
    ).toBeUndefined();
  });

  it("reads from the given schema and runs the impersonation hook in the transaction", async () => {
    const impersonate = vi.fn().mockResolvedValue(undefined);
    const page = await getTablePage(db, "things", {
      page: 1,
      itemsPerPage: 10,
      schemas: ["other"],
      impersonate,
    });
    expect(page?.columns).toEqual(["id"]);
    expect(impersonate).toHaveBeenCalledOnce();
  });
});
