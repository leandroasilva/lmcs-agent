import { describe, expect, it } from "vite-plus/test";
import type { PostgresRuntimeConfig } from "./PostgresDriver.ts";
import { mongoConnectionUri } from "./MongoDriver.ts";

const config = {
  connection: {
    id: "db",
    projectId: "project",
    name: "MongoDB",
    engine: "mongodb",
    host: "127.0.0.1",
    port: 27017,
    database: "app",
    username: "user@team",
    tls: false,
    readOnly: true,
  },
  password: "p@ss:word",
} satisfies PostgresRuntimeConfig;

describe("MongoDB connection URI", () => {
  it("escapes credentials and uses the selected authentication database", () => {
    expect(mongoConnectionUri(config)).toBe(
      "mongodb://user%40team:p%40ss%3Aword@127.0.0.1:27017/?authSource=app",
    );
    expect(
      mongoConnectionUri({
        ...config,
        connection: { ...config.connection, authDatabase: "admin" },
      }),
    ).toContain("authSource=admin");
  });

  it("encloses IPv6 hosts in brackets", () => {
    expect(
      mongoConnectionUri({ ...config, connection: { ...config.connection, host: "::1" } }),
    ).toContain("@[::1]:27017/");
  });
});
