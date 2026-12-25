import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { DatabaseConnection } from "@lmcstools/core";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  getSavedDatabaseConnection,
  listDatabaseConnections,
  readDatabasePassword,
  removeDatabaseConnection,
  saveDatabaseConnection,
} from "./DatabaseConnectionStore.ts";

const makeTestLayer = () => {
  const config = ServerConfig.layerTest(process.cwd(), { prefix: "lmcs-database-store-test-" });
  return Layer.merge(config, Layer.provide(ServerSecretStore.layer, config));
};

const connection = {
  id: "primary",
  projectId: "project-a",
  name: "Development",
  engine: "postgresql",
  host: "localhost",
  port: 5432,
  database: "app",
  username: "developer",
  tls: false,
  readOnly: true,
} satisfies DatabaseConnection;

it.layer(NodeServices.layer)("database connection persistence", (it) => {
  it.effect("keeps every connection during concurrent saves", () =>
    Effect.gen(function* () {
      yield* Effect.all(
        Array.from({ length: 12 }, (_, index) =>
          saveDatabaseConnection({
            connection: { ...connection, id: `connection-${index}` },
            password: `secret-${index}`,
          }),
        ),
        { concurrency: "unbounded" },
      );
      const saved = yield* listDatabaseConnections("project-a");
      assert.equal(saved.length, 12);
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("updates metadata without replacing a blank password and removes the secret", () =>
    Effect.gen(function* () {
      yield* saveDatabaseConnection({ connection, password: "original-secret" });
      yield* saveDatabaseConnection({
        connection: { ...connection, name: "Updated", tls: true },
        password: "",
      });

      const saved = Option.getOrThrow(yield* getSavedDatabaseConnection("project-a", "primary"));
      assert.equal(saved.connection.name, "Updated");
      assert.equal(saved.connection.tls, true);
      assert.equal(saved.password, "original-secret");

      yield* saveDatabaseConnection({
        connection: { ...saved.connection, host: "database.internal" },
        password: "replacement-secret",
      });
      assert.equal(
        Option.getOrThrow(yield* getSavedDatabaseConnection("project-a", "primary")).password,
        "replacement-secret",
      );

      const otherProject = {
        ...connection,
        projectId: "project-b",
        name: "Other",
        engine: "mongodb" as const,
        authDatabase: "admin",
      };
      yield* saveDatabaseConnection({ connection: otherProject, password: "other-secret" });
      assert.deepEqual(
        (yield* listDatabaseConnections("project-a")).map((item) => item.name),
        ["Updated"],
      );
      assert.deepEqual(
        (yield* listDatabaseConnections("project-b")).map((item) => item.name),
        ["Other"],
      );

      yield* removeDatabaseConnection("project-a", "primary");
      assert.isTrue(Option.isNone(yield* getSavedDatabaseConnection("project-a", "primary")));
      assert.isTrue(Option.isNone(yield* readDatabasePassword("project-a", "primary")));
      assert.equal(
        Option.getOrThrow(yield* getSavedDatabaseConnection("project-b", "primary")).password,
        "other-secret",
      );
      assert.equal(
        Option.getOrThrow(yield* getSavedDatabaseConnection("project-b", "primary")).connection
          .authDatabase,
        "admin",
      );
    }).pipe(Effect.provide(makeTestLayer())),
  );
});
