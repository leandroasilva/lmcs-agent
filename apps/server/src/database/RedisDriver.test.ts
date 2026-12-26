import { createClient } from "redis";
import { describe, expect, it } from "vite-plus/test";
import * as NodeCrypto from "node:crypto";
import type { PostgresRuntimeConfig } from "./PostgresDriver.ts";
import {
  executeRedisQuery,
  listRedisObjects,
  redisConnectionUrl,
  testRedisConnection,
} from "./RedisDriver.ts";

const config = {
  connection: {
    id: "redis",
    projectId: "project",
    name: "Redis",
    engine: "redis",
    host: "::1",
    port: 6379,
    database: "2",
    username: "user@local",
    tls: true,
    readOnly: true,
  },
  password: "p@ss:word",
} satisfies PostgresRuntimeConfig;

describe("Redis connection URL", () => {
  it("encodes credentials, selects TLS and preserves IPv6 hosts", () => {
    expect(redisConnectionUrl(config)).toBe("rediss://user%40local:p%40ss%3Aword@[::1]:6379/2");
  });

  it("defaults invalid database indexes to zero", () => {
    expect(
      redisConnectionUrl({
        ...config,
        connection: { ...config.connection, tls: false, host: "localhost", database: "cache" },
      }),
    ).toBe("redis://user%40local:p%40ss%3Aword@localhost:6379/0");
  });
});

const testUrl = process.env.LMCS_TEST_REDIS_URL;
const integration = testUrl ? it : it.skip;

integration("reads Redis key types and pages collection values", async () => {
  if (!testUrl) return;
  const parsed = new URL(testUrl);
  const config: PostgresRuntimeConfig = {
    connection: {
      id: "redis-integration",
      projectId: "redis-integration",
      name: "Redis integration",
      engine: "redis",
      host: parsed.hostname,
      port: Number(parsed.port || 6379),
      database: parsed.pathname.slice(1) || "0",
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      tls: parsed.protocol === "rediss:",
      readOnly: true,
    },
    password: parsed.password ? decodeURIComponent(parsed.password) : "",
  };
  const client = createClient({ url: testUrl });
  await client.connect();
  const prefix = `lmcs-test:${NodeCrypto.randomUUID()}`;
  try {
    await client.set(`${prefix}:string`, "value");
    await client.hSet(`${prefix}:hash`, { a: "1", b: "2", c: "3" });
    await client.rPush(`${prefix}:list`, ["a", "b", "c"]);
    await client.sAdd(`${prefix}:set`, ["a", "b", "c"]);
    await client.zAdd(`${prefix}:zset`, [
      { score: 1, value: "a" },
      { score: 2, value: "b" },
      { score: 3, value: "c" },
    ]);

    expect((await testRedisConnection(config)).serverVersion).toMatch(/^Redis /);
    const objects = await listRedisObjects(config);
    expect(objects.filter((object) => object.name.startsWith(prefix))).toHaveLength(5);

    for (const type of ["hash", "list", "set", "zset"] as const) {
      const first = await executeRedisQuery(
        config,
        JSON.stringify({ key: `${prefix}:${type}`, type }),
        0,
        2,
      );
      expect(first.rowCount).toBe(2);
      expect(first.hasMore).toBe(true);
      const second = await executeRedisQuery(
        config,
        JSON.stringify({ key: `${prefix}:${type}`, type }),
        1,
        2,
      );
      expect(second.rowCount).toBe(1);
      expect(second.hasMore).toBe(false);
    }

    const string = await executeRedisQuery(
      config,
      JSON.stringify({ key: `${prefix}:string`, type: "string" }),
      0,
      10,
    );
    expect(string.rows).toEqual([[`${prefix}:string`, "value"]]);
  } finally {
    const keys = await client.keys(`${prefix}:*`);
    if (keys.length > 0) await client.del(keys);
    await client.quit();
  }
});
