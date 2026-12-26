import { Kafka } from "kafkajs";
import * as amqplib from "amqplib";
import * as Effect from "effect/Effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/unstable/http";
import type { QueueConnectInput, QueueResource } from "@lmcstools/core";

const saslConfig = (input: QueueConnectInput) => {
  if (!input.connection.username) return undefined;
  const credentials = { username: input.connection.username, password: input.password };
  switch (input.connection.saslMechanism ?? "plain") {
    case "plain":
      return { mechanism: "plain" as const, ...credentials };
    case "scram-sha-256":
      return { mechanism: "scram-sha-256" as const, ...credentials };
    case "scram-sha-512":
      return { mechanism: "scram-sha-512" as const, ...credentials };
  }
};

const httpJson = (url: string, username: string, password: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const body = yield* client
        .execute(
          HttpClientRequest.get(url).pipe(
            HttpClientRequest.setHeader(
              "authorization",
              `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
            ),
          ),
        )
        .pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap((response) => response.json),
          Effect.timeout("8 seconds"),
        );
      return body;
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  );

export const queuePartitionLag = (committedOffset: string, highWatermark: string): number =>
  Math.max(0, Number(highWatermark) - Number(committedOffset));

export const rabbitAmqpUrl = (input: QueueConnectInput): string => {
  const protocol = input.connection.tls ? "amqps" : "amqp";
  const credentials = `${encodeURIComponent(input.connection.username ?? "guest")}:${encodeURIComponent(input.password)}`;
  const virtualHost = encodeURIComponent(input.connection.virtualHost ?? "/");
  return `${protocol}://${credentials}@${input.connection.host}:${input.connection.port}/${virtualHost}`;
};

export const rabbitQueueResource = (queue: {
  name: string;
  messages?: number;
  messages_ready?: number;
  messages_unacknowledged?: number;
  consumers?: number;
  message_stats?: { publish_details?: { rate?: number }; deliver_get_details?: { rate?: number } };
}): QueueResource => ({
  name: queue.name,
  kind: "queue",
  messageCount: queue.messages ?? 0,
  readyCount: queue.messages_ready ?? 0,
  unackedCount: queue.messages_unacknowledged ?? 0,
  consumers: queue.consumers ?? 0,
  publishRate: queue.message_stats?.publish_details?.rate ?? 0,
  deliverRate: queue.message_stats?.deliver_get_details?.rate ?? 0,
});

export async function testQueueConnection(input: QueueConnectInput) {
  if (input.connection.broker === "kafka") {
    const sasl = saslConfig(input);
    const kafka = new Kafka({
      brokers: [`${input.connection.host}:${input.connection.port}`],
      ...(sasl ? { sasl } : {}),
      ...(input.connection.tls ? { ssl: true } : {}),
      connectionTimeout: 8000,
      requestTimeout: 8000,
    });
    const admin = kafka.admin();
    try {
      await admin.connect();
      const metadata = await admin.describeCluster();
      return { serverVersion: `Kafka cluster (${metadata.brokers.length} brokers)` };
    } finally {
      await admin.disconnect().catch(() => undefined);
    }
  }
  const amqp = await amqplib.connect(rabbitAmqpUrl(input), {
    timeout: 8000,
    ...(input.connection.tls ? { rejectUnauthorized: true } : {}),
  });
  await amqp.close();
  const base =
    input.connection.managementUrl ??
    `http${input.connection.tls ? "s" : ""}://${input.connection.host}:${input.connection.tls ? 15671 : 15672}`;
  const overview = (await httpJson(
    `${base.replace(/\/$/, "")}/api/overview`,
    input.connection.username ?? "guest",
    input.password,
  )) as { rabbitmq_version?: string };
  return { serverVersion: `RabbitMQ ${overview.rabbitmq_version ?? "connected"}` };
}

export async function listQueueResources(
  input: QueueConnectInput,
): Promise<ReadonlyArray<QueueResource>> {
  if (input.connection.broker === "kafka") {
    const sasl = saslConfig(input);
    const kafka = new Kafka({
      brokers: [`${input.connection.host}:${input.connection.port}`],
      ...(sasl ? { sasl } : {}),
      ...(input.connection.tls ? { ssl: true } : {}),
      connectionTimeout: 8000,
      requestTimeout: 8000,
    });
    const admin = kafka.admin();
    try {
      await admin.connect();
      const topics = await admin.fetchTopicMetadata();
      const groups = await admin.listGroups();
      const resources: QueueResource[] = [];
      const listedTopics = topics.topics.slice(0, 250);
      const listedGroups = groups.groups.slice(0, 100);
      const highWatermarksByTopic = new Map<
        string,
        Awaited<ReturnType<typeof admin.fetchTopicOffsets>>
      >();
      for (const topic of listedTopics) {
        highWatermarksByTopic.set(
          topic.name,
          await admin.fetchTopicOffsets(topic.name).catch(() => []),
        );
        resources.push({ name: topic.name, kind: "topic" });
        for (const partition of topic.partitions.slice(0, 500))
          resources.push({
            name: String(partition.partitionId),
            kind: "partition",
            parent: topic.name,
          });
      }
      for (const group of listedGroups) {
        resources.push({ name: group.groupId, kind: "consumer-group" });
        const offsets = await admin.fetchOffsets({ groupId: group.groupId }).catch(() => []);
        for (const topic of offsets) {
          const highWatermarks = highWatermarksByTopic.get(topic.topic) ?? [];
          for (const partition of topic.partitions) {
            const high = highWatermarks.find(
              (candidate) => candidate.partition === partition.partition,
            )?.high;
            resources.push({
              name: `${topic.topic}[${partition.partition}]`,
              kind: "partition",
              parent: group.groupId,
              lag: queuePartitionLag(partition.offset, high ?? partition.offset),
            });
          }
        }
      }
      return resources;
    } finally {
      await admin.disconnect().catch(() => undefined);
    }
  }
  const base =
    input.connection.managementUrl ??
    `http${input.connection.tls ? "s" : ""}://${input.connection.host}:${input.connection.tls ? 15671 : 15672}`;
  const vhost = encodeURIComponent(input.connection.virtualHost ?? "/");
  const queues = (await httpJson(
    `${base.replace(/\/$/, "")}/api/queues/${vhost}`,
    input.connection.username ?? "guest",
    input.password,
  )) as Array<{
    name: string;
    messages?: number;
    messages_ready?: number;
    messages_unacknowledged?: number;
    consumers?: number;
    message_stats?: {
      publish_details?: { rate?: number };
      deliver_get_details?: { rate?: number };
    };
  }>;
  const exchanges = (await httpJson(
    `${base.replace(/\/$/, "")}/api/exchanges/${vhost}`,
    input.connection.username ?? "guest",
    input.password,
  )) as Array<{ name: string; type?: string }>;
  const bindings = (await httpJson(
    `${base.replace(/\/$/, "")}/api/bindings/${vhost}`,
    input.connection.username ?? "guest",
    input.password,
  )) as Array<{
    source: string;
    destination: string;
    destination_type: string;
    routing_key: string;
  }>;
  return [
    ...queues.slice(0, 500).map(rabbitQueueResource),
    ...exchanges.slice(0, 500).map((exchange) => ({
      name: exchange.name || "(default)",
      kind: "exchange" as const,
      parent: exchange.type,
    })),
    ...bindings.slice(0, 500).map((binding) => ({
      name: `${binding.source} → ${binding.destination} (${binding.routing_key})`,
      kind: "binding" as const,
      parent: binding.destination_type,
    })),
  ];
}
