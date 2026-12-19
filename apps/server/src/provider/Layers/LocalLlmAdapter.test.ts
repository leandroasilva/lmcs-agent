// @effect-diagnostics nodeBuiltinImport:off - Test fixtures use temporary Node filesystem helpers.
// @effect-diagnostics preferSchemaOverJson:off - The provider's wire body is JSON under test.
import { afterEach, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import { LocalLlmSettings, ThreadId, ApprovalRequestId } from "@lmcstools/core";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
      ).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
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
    ).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
    ),
  );
});

it("interrupts an in-flight SSE request and settles the turn", async () => {
  const requestStarted = await Effect.runPromise(Deferred.make<void>());
  const fetch = vi.fn((_input: unknown, init?: RequestInit) => {
    void Effect.runPromise(Deferred.succeed(requestStarted, undefined));
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    });
  });
  vi.stubGlobal("fetch", fetch);

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const adapter = yield* makeLocalLlmAdapter(config);
        yield* adapter.startSession({ threadId, runtimeMode: "full-access" });
        const completed = yield* adapter.streamEvents.pipe(
          Stream.filter((event) => event.type === "turn.completed"),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkChild,
        );
        const turn = yield* adapter.sendTurn({ threadId, input: "cancel this request" });
        yield* Deferred.await(requestStarted);
        yield* adapter.interruptTurn(threadId, turn.turnId);
        const events = yield* Fiber.join(completed);
        expect(events[0]?.payload).toMatchObject({ state: "interrupted" });
        expect(fetch).toHaveBeenCalledOnce();
        expect((yield* adapter.listSessions())[0]?.status).toBe("ready");
      }),
    ).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
    ),
  );
});

it("sends image attachments as data URLs to the local model", async () => {
  const attachmentsDir = await mkdtemp(path.join(tmpdir(), "lmcs-local-llm-image-"));
  const attachmentId = "image-1";
  await writeFile(path.join(attachmentsDir, `${attachmentId}.png`), Buffer.from("image-bytes"));
  const fetch = vi.fn().mockResolvedValue(response({ content: "A test image" }));
  vi.stubGlobal("fetch", fetch);

  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const adapter = yield* makeLocalLlmAdapter(config, {
            attachments: { fileSystem, attachmentsDir },
          });
          yield* adapter.startSession({
            threadId,
            cwd: attachmentsDir,
            runtimeMode: "full-access",
          });
          const completed = yield* adapter.streamEvents.pipe(
            Stream.filter((event) => event.type === "turn.completed"),
            Stream.take(1),
            Stream.runCollect,
            Effect.forkChild,
          );
          yield* adapter.sendTurn({
            threadId,
            input: "Describe this image",
            attachments: [
              {
                type: "image",
                id: attachmentId,
                name: "image.png",
                mimeType: "image/png",
                sizeBytes: 11,
              },
            ],
          });
          yield* Fiber.join(completed);
        }),
      ).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
        Effect.provide(NodeServices.layer),
      ),
    );

    const body = JSON.parse(fetch.mock.calls[0]?.[1].body);
    expect(body.messages.at(-1)?.content).toEqual([
      { type: "text", text: "Describe this image" },
      { type: "image_url", image_url: { url: "data:image/png;base64,aW1hZ2UtYnl0ZXM=" } },
    ]);
  } finally {
    await rm(attachmentsDir, { recursive: true, force: true });
  }
});
