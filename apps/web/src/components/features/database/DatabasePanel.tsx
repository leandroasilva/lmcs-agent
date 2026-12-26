import { useEffect, useRef, useState } from "react";
import type {
  DatabaseConnection,
  DatabaseObject,
  DatabaseQueryResult,
  EnvironmentId,
  ScopedThreadRef,
} from "@lmcstools/core";
import { useComposerDraftStore, useComposerThreadDraft } from "~/composerDraftStore";
import {
  databaseExecute,
  databaseListConnections,
  databaseListObjects,
  databaseRemoveConnection,
  databaseSaveConnection,
  databaseTestConnection,
} from "~/state/database";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatEnvironmentQueryError } from "~/state/query";
import { databaseColumnsQuery, databasePreviewQuery } from "./databaseQueries";

export function DatabasePanel({
  projectId,
  environmentId,
  threadRef,
}: {
  projectId: string;
  environmentId: EnvironmentId;
  threadRef: ScopedThreadRef;
}) {
  const draft = useComposerThreadDraft(threadRef);
  const [connections, setConnections] = useState<DatabaseConnection[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("");
  const [objects, setObjects] = useState<DatabaseObject[]>([]);
  const [query, setQuery] = useState("");
  const [queryResult, setQueryResult] = useState<DatabaseQueryResult | null>(null);
  const [page, setPage] = useState(0);
  const [queryPending, setQueryPending] = useState(false);
  const queryRequestId = useRef(0);
  const testConnection = useAtomCommand(databaseTestConnection, { reportFailure: false });
  const listObjects = useAtomCommand(databaseListObjects, { reportFailure: false });
  const loadConnections = useAtomCommand(databaseListConnections, { reportFailure: false });
  const saveConnection = useAtomCommand(databaseSaveConnection, { reportFailure: false });
  const removeConnection = useAtomCommand(databaseRemoveConnection, { reportFailure: false });
  const executeQuery = useAtomCommand(databaseExecute, { reportFailure: false });
  const selectedConnection = connections.find((item) => item.id === selectedId);
  const editingConnection = connections.find((item) => item.id === editingId);
  const addToChat = (context: string) => {
    const store = useComposerDraftStore.getState();
    const prompt = store.getComposerDraft(threadRef)?.prompt ?? draft.prompt;
    store.setPrompt(threadRef, [prompt, context].filter(Boolean).join("\n\n"));
    setStatus("Context added to chat draft");
  };

  const runQuery = async (nextPage: number, queryText = query) => {
    if (!selectedConnection || !queryText.trim()) return;
    const requestId = ++queryRequestId.current;
    setQueryPending(true);
    setStatus("Running query…");
    setQueryResult(null);
    const result = await executeQuery({
      environmentId,
      input: {
        projectId,
        connectionId: selectedConnection.id,
        query: queryText,
        page: nextPage,
        pageSize: 100,
      },
    });
    if (requestId !== queryRequestId.current) return;
    setQueryPending(false);
    if (result._tag === "Success") {
      setQueryResult(result.value);
      setPage(nextPage);
      setStatus(`${result.value.rowCount} rows · ${result.value.elapsedMs} ms`);
    } else setStatus(formatEnvironmentQueryError(result.cause));
  };
  const [name, setName] = useState("");
  const [engine, setEngine] = useState<DatabaseConnection["engine"]>("postgresql");
  const [host, setHost] = useState("localhost");
  const [port, setPort] = useState(5432);
  const [database, setDatabase] = useState("");
  const [authDatabase, setAuthDatabase] = useState("");
  const [username, setUsername] = useState("");
  const [tls, setTls] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const resetForm = () => {
    setEditingId(null);
    setName("");
    setEngine("postgresql");
    setHost("localhost");
    setPort(5432);
    setDatabase("");
    setAuthDatabase("");
    setUsername("");
    setPassword("");
    setTls(false);
  };

  useEffect(() => {
    let active = true;
    void loadConnections({ environmentId, input: { projectId } }).then((result) => {
      if (!active) return;
      if (result._tag === "Success") setConnections([...result.value]);
      else setStatus("Could not load connections");
    });
    return () => {
      active = false;
    };
  }, [environmentId, loadConnections, projectId]);

  const save = async () => {
    if (!name.trim() || !host.trim() || !database.trim()) return;
    const connection: DatabaseConnection = {
      id:
        editingId ??
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) =>
          value.toString(16).padStart(2, "0"),
        ).join(""),
      projectId,
      name: name.trim(),
      engine,
      host: host.trim(),
      port,
      database: database.trim(),
      ...(engine === "mongodb" && authDatabase.trim() ? { authDatabase: authDatabase.trim() } : {}),
      username: username.trim(),
      tls,
      readOnly: editingConnection?.readOnly ?? true,
    };
    const result = await saveConnection({ environmentId, input: { connection, password } });
    if (result._tag === "Success") {
      setConnections((current) => [
        ...current.filter((item) => item.id !== connection.id),
        connection,
      ]);
      setSelectedId(connection.id);
      queryRequestId.current += 1;
      setQueryPending(false);
      setObjects([]);
      setQueryResult(null);
      setQuery("");
      resetForm();
      setStatus("Connection saved");
    } else setStatus("Could not save connection");
  };

  return (
    <section className="h-full overflow-auto p-4" aria-label="Database">
      <h2 className="text-lg font-semibold">Database</h2>
      <p className="mt-1 text-sm text-muted-foreground">Connections for this project</p>
      <ul className="mt-4 space-y-2">
        {connections.map((connection) => (
          <li key={connection.id} className="rounded-md border p-3">
            <button
              type="button"
              className="font-medium underline"
              onClick={() => {
                setSelectedId(connection.id);
                queryRequestId.current += 1;
                setQueryPending(false);
                setObjects([]);
                setQueryResult(null);
                setPage(0);
                setQuery("");
                setStatus("");
              }}
            >
              {connection.name}
            </button>
            <div className="text-xs text-muted-foreground">
              {connection.engine} · {connection.host}:{connection.port}/{connection.database}
            </div>
            <button
              type="button"
              className="mt-2 mr-3 text-xs underline"
              onClick={() => {
                setEditingId(connection.id);
                setName(connection.name);
                setEngine(connection.engine);
                setHost(connection.host);
                setPort(connection.port);
                setDatabase(connection.database);
                setAuthDatabase(connection.authDatabase ?? "");
                setUsername(connection.username ?? "");
                setPassword("");
                setTls(connection.tls);
                formRef.current?.scrollIntoView({ block: "start" });
              }}
            >
              Edit
            </button>
            <button
              type="button"
              className="mt-2 text-xs underline"
              onClick={async () => {
                const result = await removeConnection({
                  environmentId,
                  input: { projectId, connectionId: connection.id },
                });
                if (result._tag === "Success") {
                  setConnections((current) => current.filter((item) => item.id !== connection.id));
                  if (selectedId === connection.id) {
                    setSelectedId(null);
                    queryRequestId.current += 1;
                    setQueryPending(false);
                    setObjects([]);
                    setQueryResult(null);
                  }
                  if (editingId === connection.id) resetForm();
                  setStatus("Connection removed");
                } else setStatus("Could not remove connection");
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {selectedConnection ? (
        <div className="mt-4 space-y-2 rounded-md border p-3">
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded border px-3 py-2 text-sm"
              onClick={async () => {
                setStatus("Connecting…");
                const result = await testConnection({
                  environmentId,
                  input: { projectId, connectionId: selectedConnection.id },
                });
                setStatus(
                  result._tag === "Success"
                    ? `Connected: ${result.value.serverVersion}`
                    : "Connection failed",
                );
              }}
            >
              Test connection
            </button>
            <button
              type="button"
              className="rounded border px-3 py-2 text-sm"
              onClick={async () => {
                setStatus("Loading objects…");
                const result = await listObjects({
                  environmentId,
                  input: { projectId, connectionId: selectedConnection.id },
                });
                if (result._tag === "Success") {
                  setObjects([...result.value]);
                  setStatus(`${result.value.length} objects`);
                } else setStatus("Could not load objects");
              }}
            >
              Browse objects
            </button>
          </div>
          <p role="status" className="text-sm">
            {status}
          </p>
          <ul className="space-y-2 text-sm">
            {objects.map((object) => (
              <li
                key={`${object.schema ?? ""}.${object.name}`}
                className="flex flex-wrap items-center gap-2"
              >
                <button
                  type="button"
                  className="underline"
                  onClick={() =>
                    addToChat(
                      `In the ${selectedConnection.engine} database ${selectedConnection.database}, inspect the ${object.kind} ${object.schema ? `${object.schema}.` : ""}${object.name}.`,
                    )
                  }
                >
                  {object.schema ? `${object.schema}.` : ""}
                  {object.name} · {object.kind} · Add to chat
                </button>
                <button
                  type="button"
                  className="text-xs underline"
                  onClick={() => {
                    const nextQuery =
                      selectedConnection.engine === "redis"
                        ? JSON.stringify({
                            key: object.name,
                            type: object.children[0]?.name ?? "string",
                          })
                        : databasePreviewQuery(selectedConnection, object);
                    setQuery(nextQuery);
                    void runQuery(0, nextQuery);
                  }}
                >
                  Preview rows
                </button>
                {selectedConnection.engine !== "mongodb" &&
                selectedConnection.engine !== "redis" ? (
                  <button
                    type="button"
                    className="text-xs underline"
                    onClick={() => {
                      const nextQuery = databaseColumnsQuery(selectedConnection, object);
                      if (!nextQuery) return;
                      setQuery(nextQuery);
                      void runQuery(0, nextQuery);
                    }}
                  >
                    Columns
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          <label className="block text-sm">
            {selectedConnection.engine === "mongodb"
              ? "Mongo query (JSON)"
              : selectedConnection.engine === "redis"
                ? "Redis read query (JSON)"
                : "SQL query"}
            <textarea
              className="mt-1 min-h-24 w-full rounded border bg-background p-2 font-mono"
              value={query}
              onChange={(event) => {
                queryRequestId.current += 1;
                setQueryPending(false);
                setQuery(event.target.value);
                setQueryResult(null);
                setPage(0);
              }}
              placeholder={
                selectedConnection.engine === "mongodb"
                  ? '{"collection":"users","filter":{}}'
                  : selectedConnection.engine === "redis"
                    ? '{"key":"session:123","type":"hash"}'
                    : "SELECT * FROM table_name"
              }
            />
          </label>
          <button
            type="button"
            className="rounded border px-3 py-2 text-sm"
            disabled={!query.trim() || queryPending}
            onClick={() => void runQuery(0)}
          >
            Run read query
          </button>
          <p className="text-xs text-muted-foreground">
            Queries return up to 100 rows per page. Changes to data and schema are not supported
            here.
          </p>
          {queryResult ? (
            <div className="overflow-auto">
              <button
                type="button"
                className="mb-2 text-xs underline"
                onClick={() =>
                  addToChat(
                    `In the ${selectedConnection.engine} database ${selectedConnection.database}, explain or improve this read query:\n${query}\nColumns: ${queryResult.columns.join(", ")}\nRows on this page: ${queryResult.rowCount}.`,
                  )
                }
              >
                Ask chat about query
              </button>
              <table className="min-w-full text-left text-xs">
                <thead>
                  <tr>
                    {queryResult.columns.map((column) => (
                      <th key={column} className="border p-2">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {queryResult.rows
                    .reduce<Array<{ key: string; row: readonly unknown[] }>>((rows, row) => {
                      const baseKey = JSON.stringify(row);
                      const duplicate = rows.filter((entry) =>
                        entry.key.startsWith(`${baseKey}:`),
                      ).length;
                      rows.push({ key: `${baseKey}:${duplicate}`, row });
                      return rows;
                    }, [])
                    .map(({ key, row }) => (
                      <tr key={`${page}:${key}`}>
                        {row.map((value, column) => (
                          <td
                            key={`${key}:${queryResult.columns[column] ?? column}`}
                            className="border p-2"
                          >
                            {value == null
                              ? "NULL"
                              : typeof value === "object"
                                ? JSON.stringify(value)
                                : String(value)}
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={page === 0 || queryPending}
                  onClick={() => void runQuery(page - 1)}
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={!queryResult.hasMore || queryPending}
                  onClick={() => void runQuery(page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      <form
        ref={formRef}
        className="mt-6 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <h3 className="font-medium">
          {editingConnection ? `Edit ${editingConnection.name}` : "Add database connection"}
        </h3>
        <label className="block text-sm">
          Engine
          <select
            className="mt-1 w-full rounded border bg-background p-2"
            value={engine}
            onChange={(event) => {
              const next = event.target.value as DatabaseConnection["engine"];
              setEngine(next);
              setPort(
                next === "postgresql"
                  ? 5432
                  : next === "mysql"
                    ? 3306
                    : next === "mongodb"
                      ? 27017
                      : 6379,
              );
            }}
          >
            <option value="postgresql">PostgreSQL</option>
            <option value="mysql">MySQL</option>
            <option value="mongodb">MongoDB</option>
            <option value="redis">Redis</option>
          </select>
        </label>
        <label className="block text-sm">
          Name
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </label>
        <label className="block text-sm">
          Host
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            value={host}
            onChange={(event) => setHost(event.target.value)}
            required
          />
        </label>
        <label className="block text-sm">
          Port
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(event) => setPort(Number(event.target.value))}
            required
          />
        </label>
        <label className="block text-sm">
          {engine === "redis" ? "Database index (0–15)" : "Database"}
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            value={database}
            onChange={(event) => setDatabase(event.target.value)}
            type={engine === "redis" ? "number" : "text"}
            min={engine === "redis" ? 0 : undefined}
            max={engine === "redis" ? 15 : undefined}
            step={engine === "redis" ? 1 : undefined}
            inputMode={engine === "redis" ? "numeric" : undefined}
            required
          />
        </label>
        {engine === "mongodb" ? (
          <label className="block text-sm">
            Authentication database (defaults to the database above)
            <input
              className="mt-1 w-full rounded border bg-background p-2"
              value={authDatabase}
              onChange={(event) => setAuthDatabase(event.target.value)}
              placeholder="admin"
            />
          </label>
        ) : null}
        <label className="block text-sm">
          User
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label className="block text-sm">
          {editingConnection
            ? "New password (leave blank to keep the current password)"
            : "Password"}
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={tls} onChange={(event) => setTls(event.target.checked)} />
          Use TLS
        </label>
        <button type="submit" className="rounded border px-3 py-2 text-sm">
          {editingConnection ? "Save changes" : "Add connection"}
        </button>
        {editingConnection ? (
          <button type="button" className="ml-2 text-sm underline" onClick={resetForm}>
            Cancel edit
          </button>
        ) : null}
      </form>
    </section>
  );
}
