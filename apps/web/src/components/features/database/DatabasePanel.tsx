import { useEffect, useState } from "react";
import type { DatabaseConnection, DatabaseQueryResult, EnvironmentId } from "@lmcstools/core";
import {
  databaseExecute,
  databaseListConnections,
  databaseListObjects,
  databaseRemoveConnection,
  databaseSaveConnection,
  databaseTestConnection,
} from "~/state/database";
import { useAtomCommand } from "~/state/use-atom-command";

export function DatabasePanel({
  projectId,
  environmentId,
}: {
  projectId: string;
  environmentId: EnvironmentId;
}) {
  const [connections, setConnections] = useState<DatabaseConnection[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("");
  const [objects, setObjects] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [queryResult, setQueryResult] = useState<DatabaseQueryResult | null>(null);
  const [page, setPage] = useState(0);
  const testConnection = useAtomCommand(databaseTestConnection, { reportFailure: false });
  const listObjects = useAtomCommand(databaseListObjects, { reportFailure: false });
  const loadConnections = useAtomCommand(databaseListConnections, { reportFailure: false });
  const saveConnection = useAtomCommand(databaseSaveConnection, { reportFailure: false });
  const removeConnection = useAtomCommand(databaseRemoveConnection, { reportFailure: false });
  const executeQuery = useAtomCommand(databaseExecute, { reportFailure: false });

  const runQuery = async (nextPage: number) => {
    if (!selectedId || !query.trim()) return;
    setStatus("Running query…");
    const result = await executeQuery({
      environmentId,
      input: { projectId, connectionId: selectedId, query, page: nextPage, pageSize: 100 },
    });
    if (result._tag === "Success") {
      setQueryResult(result.value);
      setPage(nextPage);
      setStatus(`${result.value.rowCount} rows · ${result.value.elapsedMs} ms`);
    } else setStatus("Query failed");
  };
  const [name, setName] = useState("");
  const [engine, setEngine] = useState<DatabaseConnection["engine"]>("postgresql");
  const [host, setHost] = useState("localhost");
  const [port, setPort] = useState(5432);
  const [database, setDatabase] = useState("");
  const [username, setUsername] = useState("");

  useEffect(() => {
    void loadConnections({ environmentId, input: { projectId } }).then((result) => {
      if (result._tag === "Success") setConnections([...result.value]);
      else setStatus("Could not load connections");
    });
  }, [environmentId, loadConnections, projectId]);

  const save = async () => {
    if (!name.trim() || !host.trim() || !database.trim()) return;
    const connection: DatabaseConnection = {
      id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) =>
        value.toString(16).padStart(2, "0"),
      ).join(""),
      projectId,
      name: name.trim(),
      engine,
      host: host.trim(),
      port,
      database: database.trim(),
      username: username.trim(),
      tls: false,
      readOnly: true,
    };
    const result = await saveConnection({ environmentId, input: { connection, password } });
    if (result._tag === "Success") {
      setConnections((current) => [...current, connection]);
      setName("");
      setPassword("");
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
                setObjects([]);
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
              className="mt-2 text-xs underline"
              onClick={async () => {
                const result = await removeConnection({
                  environmentId,
                  input: { projectId, connectionId: connection.id },
                });
                if (result._tag === "Success") {
                  setConnections((current) => current.filter((item) => item.id !== connection.id));
                  if (selectedId === connection.id) setSelectedId(null);
                  setStatus("Connection removed");
                } else setStatus("Could not remove connection");
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {connections.find((item) => item.id === selectedId) ? (
        <div className="mt-4 space-y-2 rounded-md border p-3">
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded border px-3 py-2 text-sm"
              onClick={async () => {
                const connection = connections.find((item) => item.id === selectedId);
                if (!connection) return;
                setStatus("Connecting…");
                const result = await testConnection({
                  environmentId,
                  input: { projectId, connectionId: connection.id },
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
                const connection = connections.find((item) => item.id === selectedId);
                if (!connection) return;
                setStatus("Loading objects…");
                const result = await listObjects({
                  environmentId,
                  input: { projectId, connectionId: connection.id },
                });
                if (result._tag === "Success") {
                  setObjects(result.value.map((item) => `${item.schema ?? "public"}.${item.name}`));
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
          <ul className="text-sm">
            {objects.map((object) => (
              <li key={object}>{object}</li>
            ))}
          </ul>
          <label className="block text-sm">
            {connections.find((item) => item.id === selectedId)?.engine === "mongodb"
              ? "Mongo query (JSON)"
              : "SQL query"}
            <textarea
              className="mt-1 min-h-24 w-full rounded border bg-background p-2 font-mono"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                connections.find((item) => item.id === selectedId)?.engine === "mongodb"
                  ? '{"collection":"users","filter":{}}'
                  : "SELECT * FROM table_name"
              }
            />
          </label>
          <button
            type="button"
            className="rounded border px-3 py-2 text-sm"
            onClick={() => void runQuery(0)}
          >
            Run query
          </button>
          {queryResult ? (
            <div className="overflow-auto">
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
                  {queryResult.rows.map((row, index) => (
                    <tr key={`${page}-${index}`}>
                      {row.map((value, column) => (
                        <td key={column} className="border p-2">
                          {String(value ?? "NULL")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={page === 0} onClick={() => void runQuery(page - 1)}>
                  Previous
                </button>
                <button
                  type="button"
                  disabled={!queryResult.hasMore}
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
        className="mt-6 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <h3 className="font-medium">Add database connection</h3>
        <label className="block text-sm">
          Engine
          <select
            className="mt-1 w-full rounded border bg-background p-2"
            value={engine}
            onChange={(event) => {
              const next = event.target.value as DatabaseConnection["engine"];
              setEngine(next);
              setPort(next === "postgresql" ? 5432 : next === "mysql" ? 3306 : 27017);
            }}
          >
            <option value="postgresql">PostgreSQL</option>
            <option value="mysql">MySQL</option>
            <option value="mongodb">MongoDB</option>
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
          Database
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            value={database}
            onChange={(event) => setDatabase(event.target.value)}
            required
          />
        </label>
        <label className="block text-sm">
          User
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label className="block text-sm">
          Password
          <input
            className="mt-1 w-full rounded border bg-background p-2"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button type="submit" className="rounded border px-3 py-2 text-sm">
          Add connection
        </button>
      </form>
    </section>
  );
}
