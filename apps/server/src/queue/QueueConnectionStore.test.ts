import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { QueueConnection } from "@lmcstools/core";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  getQueueConnection,
  listQueueConnections,
  removeQueueConnection,
  saveQueueConnection,
} from "./QueueConnectionStore.ts";

const makeTestLayer = () => {
  const config = ServerConfig.layerTest(process.cwd(), { prefix: "lmcs-queue-store-test-" });
  return Layer.merge(config, Layer.provide(ServerSecretStore.layer, config));
};

const connection = {
  id: "broker",
  projectId: "project-a",
  name: "Development Kafka",
  broker: "kafka",
  host: "localhost",
  port: 9092,
  tls: false,
} satisfies QueueConnection;

it.layer(NodeServices.layer)("queue connection persistence", (test) => {
  test.effect("isolates projects and preserves a saved password on metadata update", () =>
    Effect.gen(function* () {
      yield* saveQueueConnection({ connection, password: "secret-a" });
      yield* saveQueueConnection({ connection: { ...connection, name: "Renamed" }, password: "" });
      const saved = Option.getOrThrow(yield* getQueueConnection("project-a", "broker"));
      assert.equal(saved.connection.name, "Renamed");
      assert.equal(saved.password, "secret-a");
      assert.equal((yield* listQueueConnections("project-b")).length, 0);
      yield* removeQueueConnection("project-a", "broker");
      assert.isTrue(Option.isNone(yield* getQueueConnection("project-a", "broker")));
    }).pipe(Effect.provide(makeTestLayer())),
  );
});
