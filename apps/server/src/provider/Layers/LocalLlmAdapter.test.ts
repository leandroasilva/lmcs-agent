import { afterEach, expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Fiber from "effect/Fiber";
import { LocalLlmSettings, ThreadId, ApprovalRequestId } from "@lmcstools/core";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeLocalLlmAdapter } from "./LocalLlmAdapter.ts";

const config = Schema.decodeSync(LocalLlmSettings)({ model: "local-test" });
const threadId = ThreadId.make("local-agent-test");
const response = (delta: unknown) =>
  new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`);
afterEach(() => vi.unstubAllGlobals());
it("executes approved tools, sends their results back, and preserves conversation history", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "lmcs-agent-"));
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () =>
      response({
        tool_calls: [
          {
            index: 0,
            id: "write-1",
            function: { name: "write_file", arguments: '{"path":"hello.txt","content":"hello"}' },
          },
        ],
      }),
    )
    .mockImplementation(async () => response({ content: "Done" }));
  vi.stubGlobal("fetch", fetch);
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const adapter = yield* makeLocalLlmAdapter(config);
          yield* adapter.startSession({ threadId, cwd, runtimeMode: "approval-required" });
          const completed = yield* adapter.streamEvents.pipe(
            Stream.tap((event) =>
              event.type === "request.opened"
                ? adapter.respondToRequest(
                    threadId,
                    ApprovalRequestId.make(event.requestId!),
                    "accept",
                  )
                : Effect.void,
            ),
            Stream.filter((event) => event.type === "turn.completed"),
            Stream.take(1),
            Stream.runCollect,
            Effect.forkChild,
          );
          yield* adapter.sendTurn({ threadId, input: "Create hello.txt" });
          const events = yield* Fiber.join(completed);
          expect(events[0]?.payload).toEqual({ state: "completed" });
          expect(JSON.parse(fetch.mock.calls[1]?.[1].body).messages.at(-1)).toMatchObject({
            role: "tool",
            tool_call_id: "write-1",
            content: "Wrote hello.txt",
          });
          const next = yield* adapter.streamEvents.pipe(
            Stream.filter((e) => e.type === "turn.completed"),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkChild,
          );
          yield* adapter.sendTurn({ threadId, input: "What did you write?" });
          yield* Fiber.join(next);
          expect(
            JSON.parse(fetch.mock.calls[2]?.[1].body).messages.some(
              (m: { content: string }) => m.content === "Create hello.txt",
            ),
          ).toBe(true);
          yield* adapter.rollbackThread(threadId, 1);
          expect((yield* adapter.readThread(threadId)).turns).toHaveLength(1);
        }),
      ),
    );
    expect(await readFile(path.join(cwd, "hello.txt"), "utf8")).toBe("hello");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
it("ends a failed request instead of leaving a running turn", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("bad credentials", { status: 401 })),
  );
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const adapter = yield* makeLocalLlmAdapter(config);
        yield* adapter.startSession({ threadId, runtimeMode: "full-access" });
        yield* adapter.sendTurn({ threadId, input: "hello" });
        const events = yield* adapter.streamEvents.pipe(
          Stream.filter((event) => event.type === "turn.completed"),
          Stream.take(1),
          Stream.runCollect,
        );
        expect(events[0]?.payload).toMatchObject({ state: "failed" });
        expect((yield* adapter.listSessions())[0]?.status).toBe("ready");
      }),
    ),
  );
});
