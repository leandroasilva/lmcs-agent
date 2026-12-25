import type { DatabaseConnection, DatabaseObject } from "@lmcstools/core";

const quoteIdentifier = (engine: DatabaseConnection["engine"], value: string) =>
  engine === "mysql" ? `\`${value.replaceAll("`", "``")}\`` : `"${value.replaceAll('"', '""')}"`;

const quoteLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;

export function databasePreviewQuery(
  connection: DatabaseConnection,
  object: DatabaseObject,
): string {
  if (connection.engine === "mongodb") {
    return JSON.stringify({ collection: object.name, filter: {} });
  }
  const schema =
    object.schema ?? (connection.engine === "postgresql" ? "public" : connection.database);
  return `SELECT * FROM ${quoteIdentifier(connection.engine, schema)}.${quoteIdentifier(connection.engine, object.name)}`;
}

export function databaseColumnsQuery(
  connection: DatabaseConnection,
  object: DatabaseObject,
): string | null {
  if (connection.engine === "mongodb") return null;
  const schema =
    object.schema ?? (connection.engine === "postgresql" ? "public" : connection.database);
  return `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = ${quoteLiteral(schema)} AND table_name = ${quoteLiteral(object.name)} ORDER BY ordinal_position`;
}
