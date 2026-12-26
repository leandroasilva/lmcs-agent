import { describe, expect, it } from "vite-plus/test";
import { queuePartitionLag, rabbitAmqpUrl, rabbitQueueResource } from "./QueueDriver.ts";

describe("queue driver projections", () => {
  it("calculates Kafka lag from committed offset and high watermark", () => {
    expect(queuePartitionLag("38", "51")).toBe(13);
    expect(queuePartitionLag("51", "51")).toBe(0);
    expect(queuePartitionLag("52", "51")).toBe(0);
  });

  it("maps RabbitMQ counters and rates without consuming queue messages", () => {
    expect(
      rabbitQueueResource({
        name: "jobs",
        messages: 7,
        messages_ready: 5,
        messages_unacknowledged: 2,
        consumers: 1,
        message_stats: { publish_details: { rate: 3 }, deliver_get_details: { rate: 2 } },
      }),
    ).toEqual({
      name: "jobs",
      kind: "queue",
      messageCount: 7,
      readyCount: 5,
      unackedCount: 2,
      consumers: 1,
      publishRate: 3,
      deliverRate: 2,
    });
  });

  it("encodes RabbitMQ credentials and virtual hosts for AMQP", () => {
    expect(
      rabbitAmqpUrl({
        connection: {
          id: "rabbit",
          projectId: "p",
          name: "Rabbit",
          broker: "rabbitmq",
          host: "localhost",
          port: 5671,
          username: "user@host",
          virtualHost: "/team one",
          tls: true,
        },
        password: "p@ss:word",
      }),
    ).toBe("amqps://user%40host:p%40ss%3Aword@localhost:5671/%2Fteam%20one");
  });
});
