import * as Schema from "effect/Schema";
import { PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const DatabaseEngine = Schema.Literals(["postgresql", "mysql", "mongodb", "redis"]);
export type DatabaseEngine = typeof DatabaseEngine.Type;

export class DatabaseOperationError extends Schema.TaggedError<DatabaseOperationError>()(
  "DatabaseOperationError",
  { operation: Schema.Literals(["connect", "objects", "query"]), detail: Schema.String },
) {
  override get message(): string {
    return `Database ${this.operation} failed: ${this.detail}`;
  }
}

/** Persistable connection metadata. Credentials are deliberately excluded. */
export const DatabaseConnection = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  engine: DatabaseEngine,
  host: TrimmedNonEmptyString,
  port: PositiveInt,
  database: TrimmedNonEmptyString,
  authDatabase: Schema.optional(TrimmedNonEmptyString),
  username: Schema.optional(Schema.String),
  tls: Schema.Boolean,
  readOnly: Schema.Boolean,
});
export type DatabaseConnection = typeof DatabaseConnection.Type;

/** Password is accepted only for one RPC and must never be persisted or echoed. */
export const DatabaseConnectInput = Schema.Struct({
  connection: DatabaseConnection,
  password: Schema.String,
});
export type DatabaseConnectInput = typeof DatabaseConnectInput.Type;

export const DatabaseConnectionIdInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  connectionId: TrimmedNonEmptyString,
});
export type DatabaseConnectionIdInput = typeof DatabaseConnectionIdInput.Type;

export const DatabaseObjectKind = Schema.Literals([
  "database",
  "schema",
  "table",
  "view",
  "collection",
  "index",
  "key",
]);
export const DatabaseObject = Schema.Struct({
  name: TrimmedNonEmptyString,
  kind: DatabaseObjectKind,
  schema: Schema.optional(Schema.String),
  children: Schema.Array(
    Schema.Struct({
      name: TrimmedNonEmptyString,
      kind: DatabaseObjectKind,
      schema: Schema.optional(Schema.String),
    }),
  ),
});
export type DatabaseObject = typeof DatabaseObject.Type;

export const DatabaseQueryInput = Schema.Struct({
  connectionId: TrimmedNonEmptyString,
  query: Schema.String,
  page: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  pageSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
});
export type DatabaseQueryInput = typeof DatabaseQueryInput.Type;

export const DatabaseExecuteInput = Schema.Struct({
  connection: DatabaseConnection,
  password: Schema.String,
  query: Schema.String,
  page: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  pageSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
});
export type DatabaseExecuteInput = typeof DatabaseExecuteInput.Type;

export const DatabaseSavedQueryInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  connectionId: TrimmedNonEmptyString,
  query: Schema.String,
  page: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  pageSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
});
export type DatabaseSavedQueryInput = typeof DatabaseSavedQueryInput.Type;

export const DatabaseQueryResult = Schema.Struct({
  columns: Schema.Array(TrimmedNonEmptyString),
  rows: Schema.Array(Schema.Array(Schema.Unknown)),
  rowCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  elapsedMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  hasMore: Schema.Boolean,
});
export type DatabaseQueryResult = typeof DatabaseQueryResult.Type;

export const DatabaseConnectionSummary = Schema.Struct({
  connection: DatabaseConnection,
  connected: Schema.Boolean,
  detail: Schema.optional(Schema.String),
});
export type DatabaseConnectionSummary = typeof DatabaseConnectionSummary.Type;
