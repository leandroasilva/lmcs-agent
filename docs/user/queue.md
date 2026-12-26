# Queue monitoring

Open **Queue** from the `+` menu in a project thread. Add a Kafka broker or a RabbitMQ broker, test the connection, and save it to the project. Kafka connections use the broker host and port. RabbitMQ queue, exchange, and binding discovery uses the broker's management HTTP API, so that API must be enabled and reachable from the LMCS server.

Select a saved connection to inspect Kafka topics, partitions, consumer groups and partition lag, or RabbitMQ queues, exchanges and bindings with queue message and consumer counts. The selected connection refreshes every five seconds. Inspection does not consume or acknowledge messages. Credentials stay on the environment hosting the project. Kafka supports TLS and SASL PLAIN, SCRAM SHA 256, or SCRAM SHA 512.

The initial Queue panel is for monitoring. It does not publish, acknowledge, retry, or purge messages.

For broker integration tests, set `LMCS_TEST_KAFKA_BROKERS` (comma-separated host:port) or `LMCS_TEST_RABBITMQ_HOST` with `LMCS_TEST_RABBITMQ_MANAGEMENT_URL`, then run `pnpm exec vp test run apps/server/src/queue/QueueDriver.integration.test.ts`. Optional authentication and TLS settings use the matching `LMCS_TEST_KAFKA_*` and `LMCS_TEST_RABBITMQ_*` variables.
