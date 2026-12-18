// @effect-diagnostics nodeBuiltinImport:off - The tool adapter uses promise-based Node APIs outside Effect.
import { exec } from "node:child_process";
import { mkdir, readFile, writeFile, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import type { ToolCall, ToolDefinition } from "./httpClient.ts";

const definition = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
): ToolDefinition => ({
  type: "function",
  function: {
    name,
    description,
    parameters: { type: "object", properties, required, additionalProperties: false },
  },
});
const string = { type: "string" };
const assertInsideProject = (root: string, target: string) => {
  const relative = path.relative(root, target);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("File path must be inside the project");
  }
  return relative;
};
async function ensureParentDirectories(root: string, parent: string): Promise<string> {
  const relativeParent = assertInsideProject(root, parent);
  let current = root;
  for (const segment of relativeParent.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    await mkdir(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    current = await realpath(current);
    assertInsideProject(root, current);
  }
  return current;
}
export const agentTools = [
  definition("read_file", "Read a UTF-8 file in the project.", { path: string }, ["path"]),
  definition("list_files", "List a directory in the project.", { path: string }, ["path"]),
  definition(
    "write_file",
    "Write a complete UTF-8 file in the project.",
    { path: string, content: string },
    ["path", "content"],
  ),
  definition(
    "shell",
    "Execute a shell command in the project directory. Commands time out after 60 seconds.",
    { command: string },
    ["command"],
  ),
];

export async function executeAgentTool(
  call: ToolCall,
  cwd: string,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const args: unknown = JSON.parse(call.function.arguments);
  if (!args || typeof args !== "object") throw new Error("Tool arguments must be an object");
  const fields = args as Record<string, unknown>;
  const required = (key: string) => {
    const value = fields[key];
    if (typeof value !== "string") throw new Error(`Missing string argument: ${key}`);
    return value;
  };
  if (call.function.name === "shell") {
    return new Promise((resolve, reject) => {
      exec(
        required("command"),
        { cwd, signal, timeout: 60_000, maxBuffer: 64 * 1024 },
        (error, stdout, stderr) => {
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          resolve(`${stdout}${stderr}${error ? `\nCommand failed: ${error.message}` : ""}`);
        },
      );
    });
  }
  const root = await realpath(cwd);
  const requested = path.resolve(root, required("path"));
  assertInsideProject(root, requested);
  const target = await realpath(requested).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT" || call.function.name !== "write_file") throw error;
    const parent = await ensureParentDirectories(root, path.dirname(requested));
    return path.join(parent, path.basename(requested));
  });
  const relative = assertInsideProject(root, target);
  signal.throwIfAborted();
  switch (call.function.name) {
    case "read_file":
      return (await readFile(target, { encoding: "utf8", signal })).slice(0, 64 * 1024);
    case "list_files":
      return (await readdir(target)).join("\n").slice(0, 64 * 1024);
    case "write_file":
      await writeFile(target, required("content"), { encoding: "utf8", signal });
      return `Wrote ${relative}`;
    default:
      throw new Error(`Unknown tool: ${call.function.name}`);
  }
}
