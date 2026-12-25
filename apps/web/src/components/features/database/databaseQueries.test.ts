import { describe, expect, it } from "vite-plus/test";
import type { DatabaseConnection, DatabaseObject } from "@lmcstools/core";
import { databaseColumnsQuery, databasePreviewQuery } from "./databaseQueries";

const connection = {
  id: "db",
  projectId: "project",
  name: "Database",
  engine: "postgresql",
  host: "localhost",
  port: 5432,
  database: "app",
  tls: false,
  readOnly: true,
} satisfies DatabaseConnection;

describe("database object queries", () => {
  it("quotes SQL identifiers and metadata literals", () => {
    const object = {
      name: `orders'"`,
      kind: "table",
      schema: `sales'"`,
      children: [],
    } satisfies DatabaseObject;
    expect(databasePreviewQuery(connection, object)).toBe('SELECT * FROM "sales\'"""."orders\'"""');
    expect(databaseColumnsQuery(connection, object)).toContain("table_schema = 'sales''\"'");
    expect(databaseColumnsQuery(connection, object)).toContain("table_name = 'orders''\"'");
    expect(
      databasePreviewQuery({ ...connection, engine: "mysql" }, { ...object, name: "a`b" }),
    ).toBe("SELECT * FROM `sales'\"`.`a``b`");
  });

  it("prepares a MongoDB find query without interpolation", () => {
    const object = { name: 'a"b', kind: "collection", children: [] } satisfies DatabaseObject;
    expect(databasePreviewQuery({ ...connection, engine: "mongodb" }, object)).toBe(
      '{"collection":"a\\"b","filter":{}}',
    );
    expect(databaseColumnsQuery({ ...connection, engine: "mongodb" }, object)).toBeNull();
  });
});
