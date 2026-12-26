import { Kafka } from "kafkajs";
import type { QueueConnectInput, QueueResource } from "@lmcstools/core";

export async function testQueueConnection(input: QueueConnectInput) {
  if (input.connection.broker === "kafka") {
    const kafka = new Kafka({
      brokers: [`${input.connection.host}:${input.connection.port}`],
      ...(input.connection.username
        ? {
            sasl: {
              mechanism: "plain",
              username: input.connection.username,
              password: input.password,
            },
          }
        : {}),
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
  const base =
    input.connection.managementUrl ??
    `http${input.connection.tls ? "s" : ""}://${input.connection.host}:15672`;
  const response = await fetch(`${base.replace(/\/$/, "")}/api/overview`, {
    headers: {
      authorization: `Basic ${Buffer.from(`${input.connection.username ?? "guest"}:${input.password}`).toString("base64")}`,
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`RabbitMQ management API returned ${response.status}`);
  const overview = (await response.json()) as { rabbitmq_version?: string };
  return { serverVersion: `RabbitMQ ${overview.rabbitmq_version ?? "connected"}` };
}

export async function listQueueResources(
  input: QueueConnectInput,
): Promise<ReadonlyArray<QueueResource>> {
  if (input.connection.broker === "kafka") {
    const kafka = new Kafka({
      brokers: [`${input.connection.host}:${input.connection.port}`],
      ...(input.connection.username
        ? {
            sasl: {
              mechanism: "plain",
              username: input.connection.username,
              password: input.password,
            },
          }
        : {}),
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
      for (const topic of topics.topics) {
        resources.push({ name: topic.name, kind: "topic" });
        for (const partition of topic.partitions)
          resources.push({
            name: String(partition.partitionId),
            kind: "partition",
            parent: topic.name,
          });
      }
      for (const group of groups.groups)
        resources.push({ name: group.groupId, kind: "consumer-group" });
      return resources;
    } finally {
      await admin.disconnect().catch(() => undefined);
    }
  }
  const base =
    input.connection.managementUrl ??
    `http${input.connection.tls ? "s" : ""}://${input.connection.host}:15672`;
  const auth = `Basic ${Buffer.from(`${input.connection.username ?? "guest"}:${input.password}`).toString("base64")}`;
  const vhost = encodeURIComponent(input.connection.virtualHost ?? "/");
  const response = await fetch(`${base.replace(/\/$/, "")}/api/queues/${vhost}`, {
    headers: { authorization: auth },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`RabbitMQ management API returned ${response.status}`);
  const queues = (await response.json()) as Array<{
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
  return queues
    .slice(0, 500)
    .map((queue) => ({
      name: queue.name,
      kind: "queue",
      messageCount: queue.messages ?? 0,
      readyCount: queue.messages_ready ?? 0,
      unackedCount: queue.messages_unacknowledged ?? 0,
      consumers: queue.consumers ?? 0,
      publishRate: queue.message_stats?.publish_details?.rate ?? 0,
      deliverRate: queue.message_stats?.deliver_get_details?.rate ?? 0,
    }));
}
