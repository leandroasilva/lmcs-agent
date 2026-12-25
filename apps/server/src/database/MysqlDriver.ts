import mysql from "mysql2/promise";
import type { RowDataPacket } from "mysql2";
import type { DatabaseObject, DatabaseQueryResult } from "@lmcstools/core";
import type { PostgresRuntimeConfig } from "./PostgresDriver.ts";

export const mysqlConnectionOptions = (config: PostgresRuntimeConfig) => ({
  host: config.connection.host,
  port: config.connection.port,
  database: config.connection.database,
  ...(config.connection.username ? { user: config.connection.username } : {}),
  password: config.password,
  ...(config.connection.tls ? { ssl: { rejectUnauthorized: true } } : {}),
  allowPublicKeyRetrieval:
    !config.connection.tls && ["localhost", "127.0.0.1", "::1"].includes(config.connection.host),
  connectTimeout: 10_000,
});

const connect = (config: PostgresRuntimeConfig) =>
  mysql.createConnection(mysqlConnectionOptions(config));

async function withMysql<A>(
  config: PostgresRuntimeConfig,
  run: (connection: mysql.Connection) => Promise<A>,
): Promise<A> {
  const connection = await connect(config);
  try {
    return await run(connection);
  } finally {
    await connection.end();
  }
}

export const testMysqlConnection = (config: PostgresRuntimeConfig) =>
  withMysql(config, async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>("SELECT VERSION() AS version");
    return { serverVersion: String(rows[0]?.version ?? "MySQL") };
  });

export const listMysqlObjects = (
  config: PostgresRuntimeConfig,
): Promise<ReadonlyArray<DatabaseObject>> =>
  withMysql(config, async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>(
      "SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME",
      [config.connection.database],
    );
    return rows.map((row) => ({
      name: String(row.name),
      kind: row.type === "VIEW" ? ("view" as const) : ("table" as const),
      schema: config.connection.database,
      children: [],
    }));
  });

export const executeMysqlQuery = (
  config: PostgresRuntimeConfig,
  query: string,
  page: number,
  pageSize: number,
): Promise<DatabaseQueryResult> =>
  withMysql(config, async (connection) => {
    const startedAt = process.hrtime.bigint();
    const size = Math.max(1, Math.min(1000, Math.trunc(pageSize)));
    const offset = Math.max(0, Math.trunc(page)) * size;
    const sql = query.trim().replace(/;\s*$/, "");
    if (!sql) throw new Error("Empty query");
    if (config.connection.readOnly) await connection.query("START TRANSACTION READ ONLY");
    try {
      const [rows, fields] = await connection.query<RowDataPacket[]>(
        `SELECT * FROM (${sql}) AS lmcs_query_page LIMIT ? OFFSET ?`,
        [size + 1, offset],
      );
      const pageRows = rows.slice(0, size);
      const columns = fields?.map((field) => field.name) ?? [];
      return {
        columns,
        rows: pageRows.map((row) => columns.map((column) => row[column])),
        rowCount: pageRows.length,
        hasMore: rows.length > size,
        elapsedMs: Number((process.hrtime.bigint() - startedAt) / 1_000_000n),
      };
    } finally {
      if (config.connection.readOnly) await connection.query("ROLLBACK").catch(() => undefined);
    }
  });
