import { Client } from "pg";
import type { DatabaseConnection, DatabaseObject, DatabaseQueryResult } from "@lmcstools/core";

export interface PostgresRuntimeConfig {
  readonly connection: DatabaseConnection;
  /** Runtime-only secret. Never include this value in persisted metadata or logs. */
  readonly password: string;
}

export class PostgresDatabaseError extends Error {
  readonly operation: "connect" | "objects" | "query";

  constructor(operation: PostgresDatabaseError["operation"]) {
    super(`PostgreSQL ${operation} failed.`);
    this.name = "PostgresDatabaseError";
    this.operation = operation;
  }
}

export async function withPostgresClient<A>(
  config: PostgresRuntimeConfig,
  operation: PostgresDatabaseError["operation"],
  run: (client: Client) => Promise<A>,
): Promise<A> {
  const client = new Client({
    host: config.connection.host,
    port: config.connection.port,
    database: config.connection.database,
    user: config.connection.username,
    password: config.password,
    ssl: config.connection.tls ? { rejectUnauthorized: true } : false,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
    application_name: "LMCS Code",
  });
  try {
    await client.connect();
    return await run(client);
  } catch {
    throw new PostgresDatabaseError(operation);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export function testPostgresConnection(
  config: PostgresRuntimeConfig,
): Promise<{ readonly serverVersion: string }> {
  return withPostgresClient(config, "connect", async (client) => {
    const result = await client.query<{ version: string }>("SELECT version() AS version");
    return { serverVersion: result.rows[0]?.version ?? "PostgreSQL" };
  });
}

export function listPostgresObjects(
  config: PostgresRuntimeConfig,
): Promise<ReadonlyArray<DatabaseObject>> {
  return withPostgresClient(config, "objects", async (client) => {
    const result = await client.query<{
      schema_name: string;
      table_name: string;
      object_kind: string;
    }>(
      `SELECT table_schema AS schema_name, table_name,
         CASE table_type WHEN 'VIEW' THEN 'view' ELSE 'table' END AS object_kind
       FROM information_schema.tables
       WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
       ORDER BY table_schema, table_name`,
    );
    return result.rows.map((row) => ({
      name: row.table_name,
      kind: row.object_kind === "view" ? "view" : "table",
      schema: row.schema_name,
      children: [],
    }));
  });
}

export function executePostgresQuery(
  config: PostgresRuntimeConfig,
  query: string,
  page: number,
  pageSize: number,
): Promise<DatabaseQueryResult> {
  const boundedPageSize = Math.max(1, Math.min(1000, Math.trunc(pageSize)));
  const boundedPage = Math.max(0, Math.trunc(page));
  if (query.trim().length === 0) {
    return Promise.reject(new PostgresDatabaseError("query"));
  }
  return withPostgresClient(config, "query", async (client) => {
    const startedAt = process.hrtime.bigint();
    if (config.connection.readOnly) await client.query("BEGIN READ ONLY");
    try {
      const result = await client.query({
        text: `SELECT * FROM (${query.replace(/;\s*$/, "")}) AS lmcs_query_page LIMIT $1 OFFSET $2`,
        values: [boundedPageSize + 1, boundedPage * boundedPageSize],
        rowMode: "array",
      });
      const hasMore = result.rows.length > boundedPageSize;
      const rows = result.rows.slice(0, boundedPageSize);
      return {
        columns: result.fields.map((field) => field.name),
        rows,
        rowCount: rows.length,
        elapsedMs: Number((process.hrtime.bigint() - startedAt) / 1_000_000n),
        hasMore,
      };
    } finally {
      if (config.connection.readOnly) await client.query("ROLLBACK").catch(() => undefined);
    }
  });
}
