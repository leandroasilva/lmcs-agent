import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { QueueConnection, QueueConnectInput, QueueResource } from "./queue.ts";

describe("queue contracts", () => {
  it("keeps credentials out of saved broker metadata", () => {
    const connection = Schema.decodeUnknownSync(QueueConnection)({
      id: "kafka-dev",
      projectId: "project-a",
      name: "Kafka dev",
      broker: "kafka",
      host: "localhost",
      port: 9092,
      tls: false,
      saslMechanism: "scram-sha-512",
    });
    expect(connection).not.toHaveProperty("password");
    expect(connection.saslMechanism).toBe("scram-sha-512");
    expect(
      Schema.decodeUnknownSync(QueueConnectInput)({ connection, password: "secret" }).password,
    ).toBe("secret");
  });

  it("rejects invalid ports and accepts queue monitoring metrics", () => {
    expect(() =>
      Schema.decodeUnknownSync(QueueConnection)({
        id: "rabbit",
        projectId: "project-a",
        name: "Rabbit",
        broker: "rabbitmq",
        host: "localhost",
        port: 0,
        tls: false,
      }),
    ).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(QueueConnection)({
        id: "rabbit",
        projectId: "project-a",
        name: "Rabbit",
        broker: "rabbitmq",
        host: "localhost",
        port: 65536,
        tls: false,
      }),
    ).toThrow();
    expect(
      Schema.decodeUnknownSync(QueueResource)({
        name: "jobs",
        kind: "queue",
        readyCount: 4,
        unackedCount: 2,
        consumers: 1,
      }).readyCount,
    ).toBe(4);
  });
});
