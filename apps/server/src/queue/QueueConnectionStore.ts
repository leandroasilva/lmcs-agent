import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as NodeCrypto from "node:crypto";
import { QueueConnection, type QueueConnectInput } from "@lmcstools/core";
import { ServerConfig } from "../config.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

const Stored = Schema.Array(QueueConnection);
const decode = Schema.decodeEffect(Schema.fromJsonString(Stored));
const encode = Schema.encodeEffect(Schema.fromJsonString(Stored));
const lock = Semaphore.makeUnsafe(1);
const enc = new TextEncoder();
const dec = new TextDecoder();
const secretName = (projectId: string, id: string) =>
  `queue-${NodeCrypto.createHash("sha256").update(`${projectId}\0${id}`).digest("hex")}`;

export const listQueueConnections = (projectId: string) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(config.stateDir, "queue-connections.json");
    if (!(yield* fs.exists(file))) return [];
    return (yield* decode(dec.decode(yield* fs.readFile(file)))).filter(
      (item) => item.projectId === projectId,
    );
  });

export const saveQueueConnection = (input: QueueConnectInput) =>
  lock.withPermits(1)(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const secrets = yield* ServerSecretStore;
      const file = path.join(config.stateDir, "queue-connections.json");
      const previous = (yield* fs.exists(file))
        ? yield* decode(dec.decode(yield* fs.readFile(file)))
        : [];
      const exists = previous.some(
        (item) => item.id === input.connection.id && item.projectId === input.connection.projectId,
      );
      if (!exists || input.password !== "")
        yield* secrets.set(
          secretName(input.connection.projectId, input.connection.id),
          enc.encode(input.password),
        );
      const next = [
        ...previous.filter(
          (item) =>
            item.id !== input.connection.id || item.projectId !== input.connection.projectId,
        ),
        input.connection,
      ];
      const temp = `${file}.${NodeCrypto.randomUUID()}.tmp`;
      yield* fs.writeFile(temp, enc.encode(yield* encode(next)));
      yield* fs.rename(temp, file);
      return input.connection;
    }),
  );

export const getQueueConnection = (projectId: string, id: string) =>
  Effect.gen(function* () {
    const connections = yield* listQueueConnections(projectId);
    const connection = connections.find((item) => item.id === id);
    if (!connection) return Option.none<QueueConnectInput>();
    const secrets = yield* ServerSecretStore;
    const password = yield* secrets.get(secretName(projectId, id));
    return Option.map(password, (value) => ({ connection, password: dec.decode(value) }));
  });

export const removeQueueConnection = (projectId: string, id: string) =>
  lock.withPermits(1)(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const secrets = yield* ServerSecretStore;
      const file = path.join(config.stateDir, "queue-connections.json");
      if (yield* fs.exists(file)) {
        const current = yield* decode(dec.decode(yield* fs.readFile(file)));
        const temp = `${file}.${NodeCrypto.randomUUID()}.tmp`;
        yield* fs.writeFile(
          temp,
          enc.encode(
            yield* encode(current.filter((item) => item.projectId !== projectId || item.id !== id)),
          ),
        );
        yield* fs.rename(temp, file);
      }
      yield* secrets.remove(secretName(projectId, id));
    }),
  );
