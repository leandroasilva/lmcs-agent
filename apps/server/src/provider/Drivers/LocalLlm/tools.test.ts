// @effect-diagnostics nodeBuiltinImport:off - Temporary filesystem fixtures use Node's test helpers.
// @effect-diagnostics preferSchemaOverJson:off - Tool arguments are the JSON wire protocol under test.
import { afterEach, describe, expect, it } from "@effect/vitest";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ToolCall } from "./httpClient.ts";
import { executeAgentTool } from "./tools.ts";

const directories: string[] = [];
const makeDirectory = async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "lmcs-local-llm-tools-"));
  directories.push(directory);
  return directory;
};
const call = (name: string, input: Record<string, string>): ToolCall => ({
  id: "tool-1",
  type: "function",
  function: { name, arguments: JSON.stringify(input) },
});
const signal = () => new AbortController().signal;

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("local agent tools", () => {
  it("reads and writes files in the project", async () => {
    const cwd = await makeDirectory();
    const write = call("write_file", { path: "notes/result.txt", content: "agent output" });

    await mkdir(path.join(cwd, "notes"));
    expect(await executeAgentTool(write, cwd, signal())).toBe("Wrote notes/result.txt");
    expect(await readFile(path.join(cwd, "notes/result.txt"), "utf8")).toBe("agent output");
    expect(
      await executeAgentTool(call("read_file", { path: "notes/result.txt" }), cwd, signal()),
    ).toBe("agent output");
    expect(await executeAgentTool(call("list_files", { path: "notes" }), cwd, signal())).toBe(
      "result.txt",
    );
  });

  it("rejects paths that escape the project", async () => {
    const cwd = await makeDirectory();
    const outside = await makeDirectory();
    const outsideFile = path.join(outside, "secret.txt");
    const relativeOutsideFile = path.relative(cwd, outsideFile);
    await writeFile(outsideFile, "private");

    await expect(
      executeAgentTool(call("read_file", { path: relativeOutsideFile }), cwd, signal()),
    ).rejects.toThrow("inside the project");
    await expect(
      executeAgentTool(
        call("write_file", { path: relativeOutsideFile, content: "overwrite" }),
        cwd,
        signal(),
      ),
    ).rejects.toThrow("inside the project");
    expect(await readFile(outsideFile, "utf8")).toBe("private");
  });

  it.skipIf(process.platform === "win32")(
    "rejects symlink reads and writes outside the project",
    async () => {
      const cwd = await makeDirectory();
      const outside = await makeDirectory();
      const outsideFile = path.join(outside, "secret.txt");
      await writeFile(outsideFile, "private");
      await symlink(outsideFile, path.join(cwd, "linked-secret.txt"));

      await expect(
        executeAgentTool(call("read_file", { path: "linked-secret.txt" }), cwd, signal()),
      ).rejects.toThrow("inside the project");
      await expect(
        executeAgentTool(
          call("write_file", { path: "linked-secret.txt", content: "overwrite" }),
          cwd,
          signal(),
        ),
      ).rejects.toThrow("inside the project");
      expect(await readFile(outsideFile, "utf8")).toBe("private");
    },
  );

  it("runs a shell command in the project directory", async () => {
    const cwd = await makeDirectory();
    const command = `"${process.execPath}" -p "process.cwd()"`;
    expect(await executeAgentTool(call("shell", { command }), cwd, signal())).toBe(`${cwd}\n`);
  });
});
