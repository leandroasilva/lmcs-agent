import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as NodeCrypto from "node:crypto";
import { DatabaseConnection, type DatabaseConnectInput } from "@lmcstools/core";
import { ServerConfig } from "../config.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

const StoredConnections = Schema.Array(DatabaseConnection);
const StoredConnectionsJson = Schema.fromJsonString(StoredConnections);
const decodeConnections = Schema.decodeEffect(StoredConnectionsJson);
const encodeConnections = Schema.encodeEffect(StoredConnectionsJson);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const mutationLock = Semaphore.makeUnsafe(1);
const secretName = (projectId: string, connectionId: string) =>
  `database-${NodeCrypto.createHash("sha256").update(projectId).update("\0").update(connectionId).digest("hex")}`;

/** Connection metadata belongs to the environment; passwords live only in ServerSecretStore. */
export const listDatabaseConnections = (projectId: string) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(config.stateDir, "database-connections.json");
    const exists = yield* fs.exists(file);
    if (!exists) return [];
    const bytes = yield* fs.readFile(file);
    const all = yield* decodeConnections(decoder.decode(bytes));
    return all.filter((entry) => entry.projectId === projectId);
  });

export const saveDatabaseConnection = (input: DatabaseConnectInput) =>
  mutationLock.withPermits(1)(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const secrets = yield* ServerSecretStore;
      const file = path.join(config.stateDir, "database-connections.json");
      const exists = yield* fs.exists(file);
      const current = exists
        ? yield* decodeConnections(decoder.decode(yield* fs.readFile(file)))
        : [];
      const updating = current.some(
        (entry) =>
          entry.id === input.connection.id && entry.projectId === input.connection.projectId,
      );
      const next = [
        ...current.filter(
          (entry) =>
            entry.id !== input.connection.id || entry.projectId !== input.connection.projectId,
        ),
        input.connection,
      ];
      // Empty password on an existing connection means keep the stored credential.
      if (!updating || input.password !== "") {
        yield* secrets.set(
          secretName(input.connection.projectId, input.connection.id),
          encoder.encode(input.password),
        );
      }
      const pendingFile = `${file}.${NodeCrypto.randomUUID()}.tmp`;
      yield* fs.writeFile(pendingFile, encoder.encode(yield* encodeConnections(next)));
      yield* fs.rename(pendingFile, file);
      return input.connection;
    }),
  );

export const readDatabasePassword = (projectId: string, connectionId: string) =>
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore;
    const password = yield* secrets.get(secretName(projectId, connectionId));
    return Option.map(password, (value) => decoder.decode(value));
  });

export const getSavedDatabaseConnection = (projectId: string, connectionId: string) =>
  Effect.gen(function* () {
    const connections = yield* listDatabaseConnections(projectId);
    const connection = connections.find((item) => item.id === connectionId);
    if (!connection) return Option.none<DatabaseConnectInput>();
    const password = yield* readDatabasePassword(projectId, connectionId);
    return Option.map(password, (value) => ({ connection, password: value }));
  });

export const removeDatabaseConnection = (projectId: string, connectionId: string) =>
  mutationLock.withPermits(1)(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const secrets = yield* ServerSecretStore;
      const file = path.join(config.stateDir, "database-connections.json");
      if (!(yield* fs.exists(file))) return;
      const current = yield* decodeConnections(decoder.decode(yield* fs.readFile(file)));
      const next = current.filter(
        (entry) => entry.projectId !== projectId || entry.id !== connectionId,
      );
      const pendingFile = `${file}.${NodeCrypto.randomUUID()}.tmp`;
      yield* fs.writeFile(pendingFile, encoder.encode(yield* encodeConnections(next)));
      yield* fs.rename(pendingFile, file);
      yield* secrets.remove(secretName(projectId, connectionId));
    }),
  );
