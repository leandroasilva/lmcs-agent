import { describe, expect, it } from "vite-plus/test";
import type { PostgresRuntimeConfig } from "./PostgresDriver.ts";
import { mysqlConnectionOptions } from "./MysqlDriver.ts";

const config = {
  connection: {
    id: "db",
    projectId: "project",
    name: "MySQL",
    engine: "mysql",
    host: "127.0.0.1",
    port: 3306,
    database: "app",
    tls: false,
    readOnly: true,
  },
  password: "secret",
} satisfies PostgresRuntimeConfig;

describe("MySQL connection options", () => {
  it("allows public key retrieval only for non-TLS loopback connections", () => {
    expect(mysqlConnectionOptions(config).allowPublicKeyRetrieval).toBe(true);
    expect(
      mysqlConnectionOptions({
        ...config,
        connection: { ...config.connection, host: "db.example" },
      }).allowPublicKeyRetrieval,
    ).toBe(false);
    expect(
      mysqlConnectionOptions({ ...config, connection: { ...config.connection, tls: true } })
        .allowPublicKeyRetrieval,
    ).toBe(false);
  });
});
