import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import {
  DatabaseConnection,
  DatabaseConnectInput,
  DatabaseQueryInput,
  DatabaseQueryResult,
} from "./database.ts";

describe("database contracts", () => {
  it("keeps saved connection metadata separate from the transient password", () => {
    const metadata = Schema.decodeUnknownSync(DatabaseConnection)({
      id: "db-local",
      projectId: "project-a",
      name: "Local PostgreSQL",
      engine: "postgresql",
      host: "127.0.0.1",
      port: 5432,
      database: "app",
      username: "dev",
      tls: false,
      readOnly: true,
    });
    expect(metadata).not.toHaveProperty("password");

    expect(
      Schema.decodeUnknownSync(DatabaseConnectInput)({
        connection: metadata,
        password: "transient",
      }).password,
    ).toBe("transient");

    expect(
      Schema.decodeUnknownSync(DatabaseConnection)({
        ...metadata,
        engine: "mongodb",
        authDatabase: "admin",
      }).authDatabase,
    ).toBe("admin");
  });

  it("bounds query pages and validates result metadata", () => {
    expect(() =>
      Schema.decodeUnknownSync(DatabaseQueryInput)({
        connectionId: "db-local",
        query: "select 1",
        page: 0,
        pageSize: 1001,
      }),
    ).toThrow();
    expect(
      Schema.decodeUnknownSync(DatabaseQueryResult)({
        columns: ["value"],
        rows: [[1]],
        rowCount: 1,
        elapsedMs: 4,
        hasMore: false,
      }).rowCount,
    ).toBe(1);
  });
});
