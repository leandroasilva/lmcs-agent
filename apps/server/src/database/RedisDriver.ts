import { createClient, type RedisClientType } from "redis";
import type { DatabaseObject, DatabaseQueryResult } from "@lmcstools/core";
import type { PostgresRuntimeConfig } from "./PostgresDriver.ts";

type RedisClient = RedisClientType;
type RedisValueType = "string" | "hash" | "list" | "set" | "zset";

export function redisConnectionUrl(config: PostgresRuntimeConfig): string {
  const scheme = config.connection.tls ? "rediss" : "redis";
  const credentials = config.connection.username
    ? `${encodeURIComponent(config.connection.username)}:${encodeURIComponent(config.password)}@`
    : config.password
      ? `:${encodeURIComponent(config.password)}@`
      : "";
  const host =
    config.connection.host.includes(":") && !config.connection.host.startsWith("[")
      ? `[${config.connection.host}]`
      : config.connection.host;
  const database = Math.max(0, Number.parseInt(config.connection.database, 10) || 0);
  return `${scheme}://${credentials}${host}:${config.connection.port}/${database}`;
}

async function withRedis<A>(
  config: PostgresRuntimeConfig,
  run: (client: RedisClient) => Promise<A>,
): Promise<A> {
  const client = createClient({
    url: redisConnectionUrl(config),
    socket: { connectTimeout: 10_000 },
  });
  client.on("error", () => undefined);
  try {
    await client.connect();
    return await run(client);
  } finally {
    if (client.isOpen) await client.quit().catch(() => client.destroy());
  }
}

export const testRedisConnection = (config: PostgresRuntimeConfig) =>
  withRedis(config, async (client) => {
    const info = await client.info("server");
    const version = info.match(/^redis_version:(.+)$/m)?.[1]?.trim();
    return { serverVersion: version ? `Redis ${version}` : "Redis" };
  });

export const listRedisObjects = (
  config: PostgresRuntimeConfig,
): Promise<ReadonlyArray<DatabaseObject>> =>
  withRedis(config, async (client) => {
    const keys: DatabaseObject[] = [];
    for await (const batch of client.scanIterator({ COUNT: 100 })) {
      const scanned = typeof batch === "string" ? [batch] : batch;
      for (const key of scanned) {
        const kind = await client.type(key);
        keys.push({ name: key, kind: "key", children: [{ name: kind, kind: "index" }] });
        if (keys.length >= 1000) return keys;
      }
    }
    return keys;
  });

async function readHashPage(
  client: RedisClient,
  key: string,
  offset: number,
  size: number,
): Promise<{ rows: ReadonlyArray<ReadonlyArray<unknown>>; hasMore: boolean }> {
  const rows: Array<ReadonlyArray<unknown>> = [];
  let cursor = "0";
  let skipped = 0;
  do {
    const result = await client.hScan(key, cursor, {
      COUNT: Math.min(1000, Math.max(10, size + 1)),
    });
    cursor = result.cursor;
    for (const entry of result.entries) {
      if (skipped < offset) skipped += 1;
      else rows.push([entry.field, entry.value]);
      if (rows.length > size) return { rows: rows.slice(0, size), hasMore: true };
    }
  } while (cursor !== "0");
  return { rows, hasMore: false };
}

async function readSetPage(
  client: RedisClient,
  key: string,
  offset: number,
  size: number,
): Promise<{ rows: ReadonlyArray<ReadonlyArray<unknown>>; hasMore: boolean }> {
  const rows: Array<ReadonlyArray<unknown>> = [];
  let cursor = "0";
  let skipped = 0;
  do {
    const result = await client.sScan(key, cursor, {
      COUNT: Math.min(1000, Math.max(10, size + 1)),
    });
    cursor = result.cursor;
    for (const member of result.members) {
      if (skipped < offset) skipped += 1;
      else rows.push([member]);
      if (rows.length > size) return { rows: rows.slice(0, size), hasMore: true };
    }
  } while (cursor !== "0");
  return { rows, hasMore: false };
}

/** Read-only Redis query JSON: {"key":"name","type":"string|hash|list|set|zset"}. */
export const executeRedisQuery = (
  config: PostgresRuntimeConfig,
  query: string,
  page: number,
  pageSize: number,
): Promise<DatabaseQueryResult> =>
  withRedis(config, async (client) => {
    const input: unknown = JSON.parse(query);
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      throw new Error("Invalid Redis query");
    }
    const { key, type } = input as { key?: unknown; type?: unknown };
    if (
      typeof key !== "string" ||
      !key ||
      !["string", "hash", "list", "set", "zset"].includes(String(type))
    ) {
      throw new Error("Invalid Redis key query");
    }
    const redisType = type as RedisValueType;
    const size = Math.max(1, Math.min(1000, Math.trunc(pageSize)));
    const offset = Math.max(0, Math.trunc(page)) * size;
    const startedAt = process.hrtime.bigint();
    if ((await client.type(key)) !== redisType)
      throw new Error("Redis key type does not match the query");
    let columns: string[];
    let rows: ReadonlyArray<ReadonlyArray<unknown>>;
    let hasMore = false;
    switch (redisType) {
      case "string": {
        const value = await client.get(key);
        columns = ["key", "value"];
        rows = value === null ? [] : [[key, value]];
        break;
      }
      case "hash": {
        const result = await readHashPage(client, key, offset, size);
        columns = ["field", "value"];
        rows = result.rows;
        hasMore = result.hasMore;
        break;
      }
      case "list": {
        const values = await client.lRange(key, offset, offset + size);
        hasMore = values.length > size;
        columns = ["index", "value"];
        rows = values.slice(0, size).map((value, index) => [offset + index, value]);
        break;
      }
      case "set": {
        const result = await readSetPage(client, key, offset, size);
        columns = ["member"];
        rows = result.rows;
        hasMore = result.hasMore;
        break;
      }
      case "zset": {
        const values = await client.zRangeWithScores(key, offset, offset + size);
        hasMore = values.length > size;
        columns = ["member", "score"];
        rows = values.slice(0, size).map(({ value, score }) => [value, score]);
        break;
      }
    }
    return {
      columns,
      rows,
      rowCount: rows.length,
      hasMore,
      elapsedMs: Number((process.hrtime.bigint() - startedAt) / 1_000_000n),
    };
  });
