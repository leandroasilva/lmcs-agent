import { useEffect, useState } from "react";
import type {
  EnvironmentId,
  QueueConnection,
  QueueResource,
  ScopedThreadRef,
} from "@lmcstools/core";
import { useComposerDraftStore, useComposerThreadDraft } from "~/composerDraftStore";
import { useAtomCommand } from "~/state/use-atom-command";
import { randomUUID } from "~/lib/utils";
import {
  queueListConnections,
  queueListResources,
  queueRemoveConnection,
  queueSaveConnection,
  queueTestConnection,
} from "~/state/queue";

export function QueuePanel({
  projectId,
  environmentId,
  threadRef,
}: {
  projectId: string;
  environmentId: EnvironmentId;
  threadRef: ScopedThreadRef;
}) {
  const draft = useComposerThreadDraft(threadRef);
  const [connections, setConnections] = useState<QueueConnection[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [resources, setResources] = useState<ReadonlyArray<QueueResource>>([]);
  const [name, setName] = useState("");
  const [broker, setBroker] = useState<QueueConnection["broker"]>("kafka");
  const [saslMechanism, setSaslMechanism] =
    useState<NonNullable<QueueConnection["saslMechanism"]>>("plain");
  const [host, setHost] = useState("localhost");
  const [port, setPort] = useState(9092);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [tls, setTls] = useState(false);
  const [managementUrl, setManagementUrl] = useState("");
  const [status, setStatus] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [virtualHost, setVirtualHost] = useState("/");
  const list = useAtomCommand(queueListConnections, { reportFailure: false });
  const save = useAtomCommand(queueSaveConnection, { reportFailure: false });
  const test = useAtomCommand(queueTestConnection, { reportFailure: false });
  const remove = useAtomCommand(queueRemoveConnection, { reportFailure: false });
  const inspect = useAtomCommand(queueListResources, { reportFailure: false });
  useEffect(() => {
    let active = true;
    void list({ environmentId, input: { projectId } }).then((result) => {
      if (active && result._tag === "Success") setConnections([...result.value]);
    });
    return () => {
      active = false;
    };
  }, [environmentId, list, projectId]);
  const selected = connections.find((connection) => connection.id === selectedId);
  const connectionFor = (id: string): QueueConnection => ({
    id,
    projectId,
    name: name.trim(),
    broker,
    host: host.trim(),
    port,
    username: username.trim(),
    tls,
    ...(broker === "kafka" ? { saslMechanism } : {}),
    ...(broker === "rabbitmq"
      ? { ...(managementUrl.trim() ? { managementUrl: managementUrl.trim() } : {}), virtualHost }
      : {}),
  });
  const editSelected = () => {
    if (!selected) return;
    setEditingId(selected.id);
    setName(selected.name);
    setBroker(selected.broker);
    setHost(selected.host);
    setPort(selected.port);
    setUsername(selected.username ?? "");
    setSaslMechanism(selected.saslMechanism ?? "plain");
    setTls(selected.tls);
    setManagementUrl(selected.managementUrl ?? "");
    setVirtualHost(selected.virtualHost ?? "/");
    setPassword("");
  };
  const connect = async () => {
    if (!selected) return;
    const result = await inspect({
      environmentId,
      input: { projectId, connectionId: selected.id },
    });
    if (result._tag === "Success") {
      setResources(result.value);
      setStatus(`${result.value.length} resources`);
    } else setStatus("Could not inspect broker");
  };
  useEffect(() => {
    if (!selected) {
      setResources([]);
      return;
    }
    let active = true;
    let request = 0;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      const current = ++request;
      try {
        const result = await inspect({
          environmentId,
          input: { projectId, connectionId: selected.id },
        });
        if (!active || current !== request) return;
        if (result._tag === "Success") {
          setResources(result.value);
          setStatus(
            `${result.value.length} resources · updated ${new Date().toLocaleTimeString()}`,
          );
        } else setStatus("Could not inspect broker");
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [environmentId, inspect, projectId, selected?.id]);
  const saveNew = async () => {
    const connection = connectionFor(editingId ?? randomUUID());
    if (!connection.name || !connection.host) return;
    const result = await save({ environmentId, input: { connection, password } });
    if (result._tag === "Success") {
      setConnections((current) => [
        ...current.filter((item) => item.id !== connection.id),
        connection,
      ]);
      setSelectedId(connection.id);
      setEditingId(null);
      setPassword("");
      setStatus("Connection saved");
    } else setStatus("Could not save connection");
  };
  const testNew = async () => {
    const result = await test({
      environmentId,
      input: { connection: connectionFor(randomUUID()), password },
    });
    setStatus(result._tag === "Success" ? result.value.serverVersion : "Connection failed");
  };
  const removeSelected = async () => {
    if (!selected) return;
    const result = await remove({ environmentId, input: { projectId, connectionId: selected.id } });
    if (result._tag === "Success") {
      setConnections((current) => current.filter((item) => item.id !== selected.id));
      setResources([]);
      setSelectedId("");
      setStatus("Connection removed");
    }
  };
  return (
    <section className="h-full overflow-auto p-4" aria-label="Queue">
      <h2 className="text-lg font-semibold">Queue</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Inspect Kafka topics and RabbitMQ queues from this project.
      </p>
      <div className="mt-4 grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
        <input
          aria-label="Connection name"
          className="rounded-md border bg-background px-3 py-2"
          placeholder="Connection name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <select
          aria-label="Broker"
          className="rounded-md border bg-background px-3 py-2"
          value={broker}
          onChange={(e) => {
            const next = e.target.value as typeof broker;
            setBroker(next);
            setPort(next === "kafka" ? 9092 : tls ? 5671 : 5672);
          }}
        >
          <option value="kafka">Kafka</option>
          <option value="rabbitmq">RabbitMQ (AMQP 0-9-1)</option>
        </select>
        <input
          aria-label="Host"
          className="rounded-md border bg-background px-3 py-2"
          placeholder="Host"
          value={host}
          onChange={(e) => setHost(e.target.value)}
        />
        <input
          aria-label="Port"
          type="number"
          className="rounded-md border bg-background px-3 py-2"
          value={port}
          onChange={(e) => setPort(Number(e.target.value))}
        />
        <input
          aria-label="Username"
          className="rounded-md border bg-background px-3 py-2"
          placeholder="Username (optional)"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <input
          aria-label="Password"
          type="password"
          className="rounded-md border bg-background px-3 py-2"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {broker === "kafka" && username && (
          <select
            aria-label="SASL mechanism"
            className="rounded-md border bg-background px-3 py-2"
            value={saslMechanism}
            onChange={(e) => setSaslMechanism(e.target.value as typeof saslMechanism)}
          >
            <option value="plain">SASL PLAIN</option>
            <option value="scram-sha-256">SCRAM SHA 256</option>
            <option value="scram-sha-512">SCRAM SHA 512</option>
          </select>
        )}
        {broker === "rabbitmq" && (
          <input
            aria-label="Virtual host"
            className="rounded-md border bg-background px-3 py-2"
            placeholder="Virtual host"
            value={virtualHost}
            onChange={(e) => setVirtualHost(e.target.value)}
          />
        )}
        {broker === "rabbitmq" && (
          <input
            aria-label="Management URL"
            className="rounded-md border bg-background px-3 py-2"
            placeholder={`Default: ${tls ? "https" : "http"}://host:${tls ? 15671 : 15672}`}
            value={managementUrl}
            onChange={(e) => setManagementUrl(e.target.value)}
          />
        )}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={tls}
            onChange={(e) => {
              const enabled = e.target.checked;
              setTls(enabled);
              if (broker === "rabbitmq") setPort(enabled ? 5671 : 5672);
            }}
          />{" "}
          TLS
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button className="rounded-md border px-3 py-2 text-sm" onClick={() => void testNew()}>
            Test connection
          </button>
          <button className="rounded-md border px-3 py-2 text-sm" onClick={() => void saveNew()}>
            {editingId ? "Update connection" : "Save connection"}
          </button>
          {editingId && (
            <button
              className="rounded-md border px-3 py-2 text-sm"
              onClick={() => {
                setEditingId(null);
                setName("");
                setPassword("");
              }}
            >
              Cancel edit
            </button>
          )}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <select
          aria-label="Saved connection"
          className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2"
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
        >
          <option value="">Select a connection</option>
          {connections.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.broker}
            </option>
          ))}
        </select>
        <button
          className="rounded-md border px-3 py-2 text-sm"
          disabled={!selected}
          onClick={editSelected}
        >
          Edit
        </button>
        <button
          className="rounded-md border px-3 py-2 text-sm"
          disabled={!selected}
          onClick={() => void connect()}
        >
          Refresh
        </button>
        <button
          className="rounded-md border px-3 py-2 text-sm"
          disabled={!selected}
          onClick={() => void removeSelected()}
        >
          Remove
        </button>
      </div>
      {status && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          {status}
        </p>
      )}
      <ul className="mt-3 divide-y rounded-md border">
        {resources.map((resource, index) => (
          <li
            key={`${resource.kind}:${resource.parent ?? ""}:${resource.name}:${index}`}
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
          >
            <span>
              <span className="text-muted-foreground">{resource.kind}</span>{" "}
              {resource.parent ? `${resource.parent} / ` : ""}
              {resource.name}
            </span>
            <span className="flex items-center gap-2">
              {resource.kind === "queue" && (
                <span className="text-muted-foreground">
                  {resource.readyCount ?? 0} ready · {resource.unackedCount ?? 0} unacked ·{" "}
                  {resource.consumers ?? 0} consumers
                </span>
              )}
              {resource.lag !== undefined && (
                <span className="text-muted-foreground">lag {resource.lag}</span>
              )}
              <button
                className="rounded border px-2 py-1 text-xs"
                onClick={() => {
                  const store = useComposerDraftStore.getState();
                  const prompt = store.getComposerDraft(threadRef)?.prompt ?? draft.prompt;
                  store.setPrompt(
                    threadRef,
                    [
                      prompt,
                      `Queue ${selected?.broker ?? "resource"}: ${resource.parent ? `${resource.parent} / ` : ""}${resource.name}`,
                    ]
                      .filter(Boolean)
                      .join("\n\n"),
                  );
                  setStatus("Resource context added to chat draft");
                }}
              >
                Add to chat
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
