import { MongoClient, type Document } from "mongodb";
import * as Schema from "effect/Schema";
import type { DatabaseObject, DatabaseQueryResult } from "@lmcstools/core";
import type { PostgresRuntimeConfig } from "./PostgresDriver.ts";

export function mongoConnectionUri(config: PostgresRuntimeConfig): string {
  const username = config.connection.username;
  const credential = username
    ? `${encodeURIComponent(username)}:${encodeURIComponent(config.password)}@`
    : "";
  const host =
    config.connection.host.includes(":") && !config.connection.host.startsWith("[")
      ? `[${config.connection.host}]`
      : config.connection.host;
  return `mongodb://${credential}${host}:${config.connection.port}/?authSource=${encodeURIComponent(config.connection.authDatabase ?? config.connection.database)}`;
}

async function withMongo<A>(
  config: PostgresRuntimeConfig,
  run: (client: MongoClient) => Promise<A>,
): Promise<A> {
  const uri = mongoConnectionUri(config);
  const client = new MongoClient(uri, {
    tls: config.connection.tls,
    serverSelectionTimeoutMS: 10_000,
  });
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.close();
  }
}

export const testMongoConnection = (config: PostgresRuntimeConfig) =>
  withMongo(config, async (client) => {
    await client.db(config.connection.database).command({ ping: 1 });
    return { serverVersion: "MongoDB" };
  });

export const listMongoObjects = (
  config: PostgresRuntimeConfig,
): Promise<ReadonlyArray<DatabaseObject>> =>
  withMongo(config, async (client) => {
    const collections = await client
      .db(config.connection.database)
      .listCollections({}, { nameOnly: true })
      .toArray();
    return collections.map((item) => ({
      name: item.name,
      kind: "collection" as const,
      children: [],
    }));
  });

/** Mongo queries use {"collection":"name","filter":{...}} rather than SQL. */
export const executeMongoQuery = (
  config: PostgresRuntimeConfig,
  query: string,
  page: number,
  pageSize: number,
): Promise<DatabaseQueryResult> =>
  withMongo(config, async (client) => {
    const startedAt = process.hrtime.bigint();
    const parsed = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown))(query);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      throw new Error("Invalid Mongo query");
    const input = parsed as Record<string, unknown>;
    if (typeof input.collection !== "string" || !input.collection)
      throw new Error("Collection required");
    const filter = input.filter;
    if (typeof filter !== "object" || filter === null || Array.isArray(filter))
      throw new Error("Filter object required");
    const size = Math.max(1, Math.min(1000, Math.trunc(pageSize)));
    const offset = Math.max(0, Math.trunc(page)) * size;
    const documents = await client
      .db(config.connection.database)
      .collection(input.collection)
      .find(filter as Document)
      .skip(offset)
      .limit(size + 1)
      .toArray();
    const rows = documents.slice(0, size);
    return {
      columns: ["document"],
      rows: rows.map((document) => [document]),
      rowCount: rows.length,
      hasMore: documents.length > size,
      elapsedMs: Number((process.hrtime.bigint() - startedAt) / 1_000_000n),
    };
  });
