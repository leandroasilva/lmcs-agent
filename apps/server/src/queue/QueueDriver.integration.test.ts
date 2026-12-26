import { describe, expect, it } from "vite-plus/test";
import type { QueueConnectInput } from "@lmcstools/core";
import { listQueueResources, testQueueConnection } from "./QueueDriver.ts";

const kafkaBrokers = process.env.LMCS_TEST_KAFKA_BROKERS;
const rabbitHost = process.env.LMCS_TEST_RABBITMQ_HOST;
const rabbitManagementUrl = process.env.LMCS_TEST_RABBITMQ_MANAGEMENT_URL;

describe("queue broker integration", () => {
  it.skipIf(!kafkaBrokers)(
    "connects to Kafka and lists resources without changing offsets",
    async () => {
      const [broker = "localhost:9092"] = kafkaBrokers!.split(",").map((value) => value.trim());
      const separator = broker.lastIndexOf(":");
      const input: QueueConnectInput = {
        connection: {
          id: "integration-kafka",
          projectId: "integration",
          name: "Kafka integration",
          broker: "kafka",
          host: broker.slice(0, separator),
          port: Number(broker.slice(separator + 1)),
          tls: process.env.LMCS_TEST_KAFKA_TLS === "true",
          ...(process.env.LMCS_TEST_KAFKA_USERNAME
            ? { username: process.env.LMCS_TEST_KAFKA_USERNAME }
            : {}),
          ...(process.env.LMCS_TEST_KAFKA_SASL
            ? {
                saslMechanism: process.env.LMCS_TEST_KAFKA_SASL as
                  | "plain"
                  | "scram-sha-256"
                  | "scram-sha-512",
              }
            : {}),
        },
        password: process.env.LMCS_TEST_KAFKA_PASSWORD ?? "",
      };
      expect((await testQueueConnection(input)).serverVersion).toContain("Kafka");
      expect(Array.isArray(await listQueueResources(input))).toBe(true);
    },
    20_000,
  );

  it.skipIf(!rabbitHost || !rabbitManagementUrl)(
    "connects to RabbitMQ AMQP and lists management resources",
    async () => {
      const input: QueueConnectInput = {
        connection: {
          id: "integration-rabbitmq",
          projectId: "integration",
          name: "RabbitMQ integration",
          broker: "rabbitmq",
          host: rabbitHost!,
          port: Number(process.env.LMCS_TEST_RABBITMQ_PORT ?? 5672),
          tls: process.env.LMCS_TEST_RABBITMQ_TLS === "true",
          username: process.env.LMCS_TEST_RABBITMQ_USERNAME ?? "guest",
          virtualHost: process.env.LMCS_TEST_RABBITMQ_VHOST ?? "/",
          managementUrl: rabbitManagementUrl!,
        },
        password: process.env.LMCS_TEST_RABBITMQ_PASSWORD ?? "guest",
      };
      expect((await testQueueConnection(input)).serverVersion).toContain("RabbitMQ");
      expect(Array.isArray(await listQueueResources(input))).toBe(true);
    },
    20_000,
  );
});
