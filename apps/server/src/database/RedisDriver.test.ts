import { describe, expect, it } from "vite-plus/test";
import type { PostgresRuntimeConfig } from "./PostgresDriver.ts";
import { redisConnectionUrl } from "./RedisDriver.ts";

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
