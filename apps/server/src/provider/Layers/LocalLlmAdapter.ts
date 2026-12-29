// @effect-diagnostics nodeBuiltinImport:off
import { randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import {
  DEFAULT_RUNTIME_MODE,
  EventId,
  ProviderDriverKind,
  RuntimeItemId,
  RuntimeRequestId,
  TurnId,
  type LocalLlmSettings,
  type ProviderInstanceId,
  type ProviderRuntimeEvent,
  type ProviderSession,
  type ThreadId,
  type ProviderApprovalDecision,
} from "@lmcstools/core";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Scope from "effect/Scope";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/unstable/http/HttpClient";
import { ProviderAdapterRequestError, ProviderAdapterSessionNotFoundError } from "../Errors.ts";
import { resolveAttachmentPath } from "../../attachmentStore.ts";
import {
  chatCompletionStream,
  type ContentPart,
  type ChatMessage,
  type ToolCall,
} from "../Drivers/LocalLlm/httpClient.ts";
import { agentTools, executeAgentTool } from "../Drivers/LocalLlm/tools.ts";
import type { ProviderAdapterShape } from "../Services/ProviderAdapter.ts";

const PROVIDER = ProviderDriverKind.make("localLlm");
const MAX_TOOL_ROUNDS = 1000;
type AdapterError = ProviderAdapterRequestError | ProviderAdapterSessionNotFoundError;
type Adapter = ProviderAdapterShape<AdapterError>;
interface SessionContext {
  session: ProviderSession;
  messages: ChatMessage[];
  turns: Array<{ id: TurnId; items: unknown[]; messageStart: number }>;
  active:
    | { id: TurnId; controller: AbortController; finished: Deferred.Deferred<void> }
    | undefined;
  pending: Map<string, Deferred.Deferred<ProviderApprovalDecision>>;
  model: string;
}
export function makeLocalLlmAdapter(
  config: LocalLlmSettings,
  options: {
    readonly instanceId?: ProviderInstanceId;
    readonly attachments?: {
      readonly fileSystem: FileSystem.FileSystem;
      readonly attachmentsDir: string;
    };
  } = {},
) {
  return Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const httpClient = yield* HttpClient.HttpClient;
    const sessions = new Map<ThreadId, SessionContext>();
    const events = yield* Queue.unbounded<ProviderRuntimeEvent>();
    const emit = (event: ProviderRuntimeEvent) => Queue.offer(events, event).pipe(Effect.asVoid);
    const stamp = Effect.fnUntraced(function* (threadId: ThreadId, turnId?: TurnId) {
      return {
        eventId: EventId.make(randomUUID()),
        provider: PROVIDER,
        threadId,
        turnId,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      };
    });
    const failure = (method: string, detail: string) =>
      new ProviderAdapterRequestError({ provider: PROVIDER, method, detail });
    const getSession = (threadId: ThreadId) => {
      const context = sessions.get(threadId);
      return context
        ? Effect.succeed(context)
        : Effect.fail(new ProviderAdapterSessionNotFoundError({ provider: PROVIDER, threadId }));
    };
    const startSession: Adapter["startSession"] = (input) =>
      Effect.gen(function* () {
        const existing = sessions.get(input.threadId);
        if (existing) return existing.session;
        if (input.resumeCursor)
          return yield* failure(
            "startSession",
            "This agent cannot resume a session after a server restart. Start a new session.",
          );
        const now = DateTime.formatIso(yield* DateTime.now);
        const session: ProviderSession = {
          provider: PROVIDER,
          ...(options.instanceId ? { providerInstanceId: options.instanceId } : {}),
          threadId: input.threadId,
          cwd: input.cwd ?? process.cwd(),
          runtimeMode: input.runtimeMode ?? DEFAULT_RUNTIME_MODE,
          status: "ready",
          createdAt: now,
          updatedAt: now,
        };
        sessions.set(input.threadId, {
          session,
          messages: [
            {
              role: "system",
              content: `You are LMCS Agent, a coding agent working in ${session.cwd}. Use tools to inspect files, make requested changes and verify them. Follow project AGENTS.md instructions; read them before editing. Never claim tools ran unless their results confirm it. Tool paths are relative to the project. Ask before destructive operations.`,
            },
          ],
          turns: [],
          active: undefined,
          pending: new Map(),
          model: input.modelSelection?.model ?? config.model,
        });
        yield* emit({ ...(yield* stamp(input.threadId)), type: "session.started", payload: {} });
        return session;
      });
    const sendTurn: Adapter["sendTurn"] = (input) =>
      Effect.gen(function* () {
        const context = yield* getSession(input.threadId);
        if (context.active) return yield* failure("sendTurn", "A turn is already running");
        if (!input.input) return yield* failure("sendTurn", "A text prompt is required");
        context.model = input.modelSelection?.model ?? context.model;
        if (!context.model)
          return yield* failure(
            "sendTurn",
            "Select a model in provider settings or the model picker",
          );
        let content: string | ContentPart[] = input.input;
        for (const attachment of input.attachments ?? []) {
          if (attachment.type !== "image") continue;
          if (
            !["image/jpeg", "image/png", "image/gif", "image/webp"].includes(attachment.mimeType)
          ) {
            return yield* failure(
              "sendTurn",
              `Unsupported image attachment type '${attachment.mimeType}'.`,
            );
          }
          const attachmentServices = options.attachments;
          if (!attachmentServices)
            return yield* failure("sendTurn", "Image attachments are unavailable in this runtime.");
          const attachmentPath = resolveAttachmentPath({
            attachmentsDir: attachmentServices.attachmentsDir,
            attachment,
          });
          if (!attachmentPath)
            return yield* failure("sendTurn", `Invalid attachment id '${attachment.id}'.`);
          const bytes = yield* attachmentServices.fileSystem
            .readFile(attachmentPath)
            .pipe(Effect.mapError(() => failure("sendTurn", "Failed to read image attachment.")));
          const contentParts: ContentPart[] =
            typeof content === "string" ? [{ type: "text", text: content }] : content;
          contentParts.push({
            type: "image_url",
            image_url: {
              url: `data:${attachment.mimeType};base64,${Buffer.from(bytes).toString("base64")}`,
            },
          });
          content = contentParts;
        }
        const turnId = TurnId.make(randomUUID());
        const controller = new AbortController();
        const finished = yield* Deferred.make<void>();
        context.active = { id: turnId, controller, finished };
        const turn = { id: turnId, items: [] as unknown[], messageStart: context.messages.length };
        context.turns.push(turn);
        context.messages.push({ role: "user", content });
        context.session = { ...context.session, status: "running", activeTurnId: turnId };
        const run = Effect.gen(function* () {
          yield* emit({
            ...(yield* stamp(input.threadId, turnId)),
            type: "turn.started",
            payload: { model: context.model },
          });
          for (let step = 0; step < MAX_TOOL_ROUNDS; step++) {
            if (controller.signal.aborted) return;
            const calls = new Map<number, { id: string; name: string; arguments: string }>();
            let content = "";
            let reasoningContent = "";
            const tools =
              input.interactionMode === "plan"
                ? agentTools.filter((tool) =>
                    ["read_file", "list_files"].includes(tool.function.name),
                  )
                : agentTools;
            yield* Effect.raceFirst(
              chatCompletionStream(
                httpClient,
                { ...config, model: context.model },
                { messages: context.messages, tools, signal: controller.signal },
              ).pipe(
                Stream.runForEach((delta) =>
                  Effect.gen(function* () {
                    if (delta.type === "reasoning" && delta.text) reasoningContent += delta.text;
                    if (delta.type === "text" && delta.text) {
                      content += delta.text;
                      yield* emit({
                        ...(yield* stamp(input.threadId, turnId)),
                        type: "content.delta",
                        payload: {
                          streamKind: "assistant_text",
                          delta: delta.text,
                          contentIndex: step,
                        },
                      });
                    }
                    if (delta.toolCall && delta.type !== "toolCallEnd") {
                      const fragment = delta.toolCall;
                      const call = calls.get(fragment.index) ?? { id: "", name: "", arguments: "" };
                      if (fragment.id) call.id = fragment.id;
                      if (fragment.name) call.name += fragment.name;
                      if (fragment.arguments) call.arguments += fragment.arguments;
                      calls.set(fragment.index, call);
                    }
                  }),
                ),
              ),
              waitForAbort(controller.signal),
            );
            const toolCalls: ToolCall[] = [...calls.values()].map((call) => ({
              id: call.id || randomUUID(),
              type: "function",
              function: { name: call.name, arguments: call.arguments || "{}" },
            }));
            const message: ChatMessage = {
              role: "assistant",
              content,
              ...(reasoningContent ? { reasoningContent } : {}),
              ...(toolCalls.length ? { toolCalls } : {}),
            };
            context.messages.push(message);
            turn.items.push(message);
            if (!toolCalls.length) return;
            for (const call of toolCalls) {
              const itemId = RuntimeItemId.make(call.id);
              yield* emit({
                ...(yield* stamp(input.threadId, turnId)),
                itemId,
                type: "item.started",
                payload: {
                  itemType: "dynamic_tool_call",
                  status: "inProgress",
                  title: call.function.name,
                  data: { toolName: call.function.name, toolInput: call.function.arguments },
                },
              });
              const result = yield* Effect.gen(function* () {
                if (!tools.some((tool) => tool.function.name === call.function.name))
                  return "Tool is not available in this mode";
                const write = call.function.name === "write_file";
                const shell = call.function.name === "shell";
                const mode = context.session.runtimeMode;
                if (
                  (write || shell) &&
                  mode !== "full-access" &&
                  !(write && mode === "auto-accept-edits")
                ) {
                  const requestId = RuntimeRequestId.make(randomUUID());
                  const answer = yield* Deferred.make<ProviderApprovalDecision>();
                  context.pending.set(requestId, answer);
                  const requestType = shell ? "command_execution_approval" : "file_change_approval";
                  yield* emit({
                    ...(yield* stamp(input.threadId, turnId)),
                    requestId,
                    type: "request.opened",
                    payload: {
                      requestType,
                      detail: call.function.arguments,
                      args: { toolName: call.function.name, arguments: call.function.arguments },
                    },
                  });
                  const decision = yield* Deferred.await(answer);
                  context.pending.delete(requestId);
                  yield* emit({
                    ...(yield* stamp(input.threadId, turnId)),
                    requestId,
                    type: "request.resolved",
                    payload: { requestType, decision },
                  });
                  if (!["accept", "acceptForSession", "acceptAlways"].includes(decision))
                    return "User declined this tool call";
                }
                return yield* Effect.tryPromise({
                  try: () =>
                    executeAgentTool(call, context.session.cwd ?? process.cwd(), controller.signal),
                  catch: (cause) =>
                    failure("tool", cause instanceof Error ? cause.message : String(cause)),
                });
              }).pipe(Effect.catch((error) => Effect.succeed(error.message)));
              context.messages.push({ role: "tool", toolCallId: call.id, content: result });
              yield* emit({
                ...(yield* stamp(input.threadId, turnId)),
                itemId,
                type: "item.completed",
                payload: {
                  itemType: "dynamic_tool_call",
                  status: "completed",
                  title: call.function.name,
                  data: { toolName: call.function.name, toolResult: result },
                },
              });
            }
          }
          return yield* failure(
            "sendTurn",
            `Agent reached the limit of ${MAX_TOOL_ROUNDS} tool rounds. Send another message to continue.`,
          );
        }).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                yield* emit({
                  ...(yield* stamp(input.threadId, turnId)),
                  type: "turn.completed",
                  payload: { state: controller.signal.aborted ? "interrupted" : "completed" },
                });
              }),
            onFailure: (error) =>
              Effect.gen(function* () {
                yield* emit({
                  ...(yield* stamp(input.threadId, turnId)),
                  type: "turn.completed",
                  payload: {
                    state: controller.signal.aborted ? "interrupted" : "failed",
                    errorMessage: error.message,
                  },
                });
              }),
          }),
          Effect.ensuring(
            Effect.gen(function* () {
              context.active = undefined;
              context.session = { ...context.session, status: "ready", activeTurnId: undefined };
              yield* Deferred.succeed(finished, undefined);
            }),
          ),
        );
        yield* run.pipe(Effect.forkIn(scope));
        return { threadId: input.threadId, turnId };
      });
    const interruptTurn: Adapter["interruptTurn"] = (threadId, turnId) =>
      Effect.gen(function* () {
        const context = yield* getSession(threadId);
        const active = context.active;
        if (!active || (turnId && active.id !== turnId)) return;
        active.controller.abort();
        for (const answer of context.pending.values()) yield* Deferred.succeed(answer, "cancel");
        yield* Deferred.await(active.finished);
      });
    const stopSession: Adapter["stopSession"] = (threadId) =>
      Effect.gen(function* () {
        yield* interruptTurn(threadId);
        sessions.delete(threadId);
        yield* emit({ ...(yield* stamp(threadId)), type: "session.exited", payload: {} });
      });
    const stopAll = () =>
      Effect.forEach([...sessions.keys()], stopSession, { discard: true }).pipe(Effect.ignore);
    yield* Effect.addFinalizer(stopAll);
    return {
      provider: PROVIDER,
      capabilities: { sessionModelSwitch: "in-session", supportsConversationRollback: true },
      startSession,
      sendTurn,
      interruptTurn,
      stopSession,
      stopAll,
      respondToRequest: (threadId, requestId, decision) =>
        Effect.gen(function* () {
          const context = yield* getSession(threadId);
          const answer = context.pending.get(requestId);
          if (!answer)
            return yield* failure("respondToRequest", "Approval request is no longer pending");
          yield* Deferred.succeed(answer, decision);
        }),
      respondToUserInput: () =>
        Effect.fail(failure("respondToUserInput", "No user input request is pending")),
      listSessions: () =>
        Effect.sync(() => [...sessions.values()].map((context) => context.session)),
      hasSession: (threadId) => Effect.sync(() => sessions.has(threadId)),
      readThread: (threadId) =>
        Effect.map(getSession(threadId), (context) => ({ threadId, turns: context.turns })),
      rollbackThread: (threadId, numTurns) =>
        Effect.gen(function* () {
          const context = yield* getSession(threadId);
          if (context.active)
            return yield* failure(
              "rollbackThread",
              "Interrupt the active turn before rolling back",
            );
          if (!Number.isInteger(numTurns) || numTurns < 0)
            return yield* failure("rollbackThread", "Invalid turn count");
          if (numTurns > 0) {
            const removed = context.turns.splice(Math.max(0, context.turns.length - numTurns));
            if (removed[0]) context.messages.splice(removed[0].messageStart);
          }
          return { threadId, turns: context.turns };
        }),
      streamEvents: Stream.fromQueue(events),
    } satisfies Adapter;
  });
}

function waitForAbort(signal: AbortSignal): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const onAbort = () => resume(Effect.void);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", onAbort));
  });
}
