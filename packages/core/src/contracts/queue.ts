import * as Schema from "effect/Schema";
import { PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const QueueBroker = Schema.Literals(["kafka", "rabbitmq"]);
export type QueueBroker = typeof QueueBroker.Type;

export const QueueConnection = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  broker: QueueBroker,
  host: TrimmedNonEmptyString,
  port: PositiveInt.check(Schema.isLessThanOrEqualTo(65535)),
  username: Schema.optional(Schema.String),
  saslMechanism: Schema.optional(Schema.Literals(["plain", "scram-sha-256", "scram-sha-512"])),
  virtualHost: Schema.optional(Schema.String),
  tls: Schema.Boolean,
  managementUrl: Schema.optional(Schema.String),
});
export type QueueConnection = typeof QueueConnection.Type;

export const QueueConnectInput = Schema.Struct({
  connection: QueueConnection,
  password: Schema.String,
});
export type QueueConnectInput = typeof QueueConnectInput.Type;

export const QueueConnectionIdInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  connectionId: TrimmedNonEmptyString,
});
export type QueueConnectionIdInput = typeof QueueConnectionIdInput.Type;

export const QueueResource = Schema.Struct({
  name: TrimmedNonEmptyString,
  kind: Schema.Literals(["topic", "partition", "consumer-group", "queue", "exchange", "binding"]),
  parent: Schema.optional(Schema.String),
  messageCount: Schema.optional(Schema.Number),
  readyCount: Schema.optional(Schema.Number),
  unackedCount: Schema.optional(Schema.Number),
  consumers: Schema.optional(Schema.Number),
  lag: Schema.optional(Schema.Number),
  publishRate: Schema.optional(Schema.Number),
  deliverRate: Schema.optional(Schema.Number),
});
export type QueueResource = typeof QueueResource.Type;

export class QueueOperationError extends Schema.TaggedError<QueueOperationError>()(
  "QueueOperationError",
  {
    operation: Schema.Literals(["connect", "resources"]),
    detail: Schema.String,
  },
) {
  override get message() {
    return `Queue ${this.operation} failed: ${this.detail}`;
  }
}
