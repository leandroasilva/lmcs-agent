import {
  AgentWorkflowRun,
  CommandId,
  DEFAULT_RUNTIME_MODE,
  MessageId,
  ThreadId,
  applyAgentWorkflowRunEvent,
  type OrchestrationEvent,
} from "@lmcstools/core";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { makeDrainableWorker } from "@lmcstools/core/DrainableWorker";
import { OrchestrationEngineService } from "./Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "./Services/ProjectionSnapshotQuery.ts";

export interface AgentWorkflowRunReactorShape {
  readonly start: () => Effect.Effect<void>;
  readonly drain: Effect.Effect<void>;
}

export class AgentWorkflowRunReactor extends Context.Service<
  AgentWorkflowRunReactor,
  AgentWorkflowRunReactorShape
>()("lmcs/orchestration/Services/AgentWorkflowRunReactor") {}

const isTerminal = (run: AgentWorkflowRun) =>
  run.status === "succeeded" || run.status === "failed" || run.status === "cancelled";

const threadIdForStep = (runId: string, stepId: string) =>
  ThreadId.make(`workflow-run:${runId}:${stepId}`);

const makeAgentWorkflowRunReactor = Effect.gen(function* () {
  const engine = yield* OrchestrationEngineService;
  const snapshots = yield* ProjectionSnapshotQuery;
  const crypto = yield* Crypto.Crypto;
  const currentRuns = new Map<string, AgentWorkflowRun>();
  const queuedRunIds = new Set<string>();

  const timestamp = Effect.map(DateTime.now, DateTime.formatIso);
  const persist = (run: AgentWorkflowRun) =>
    Effect.gen(function* () {
      const commandId = CommandId.make(yield* crypto.randomUUIDv4);
      yield* engine.dispatch({
        type: "agent.workflow-run.update",
        commandId,
        projectId: run.projectId,
        run,
        createdAt: run.updatedAt,
      });
      currentRuns.set(run.id, run);
      return run;
    });

  const transition = (
    run: AgentWorkflowRun,
    event: Parameters<typeof applyAgentWorkflowRunEvent>[1],
  ) =>
    Effect.gen(function* () {
      const result = applyAgentWorkflowRunEvent(run, event);
      if (!result.ok) {
        yield* Effect.logWarning("workflow run transition was rejected", {
          runId: run.id,
          eventType: event.type,
          reason: result.reason,
        });
        return Option.none<AgentWorkflowRun>();
      }
      return Option.some(yield* persist(result.run));
    });

  const failStep = (run: AgentWorkflowRun, stepId: string, detail: string) =>
    Effect.gen(function* () {
      const at = yield* timestamp;
      const next = yield* transition(run, {
        type: "step.failed",
        stepId,
        error: detail.slice(0, 2_000),
        at,
      });
      if (Option.isSome(next)) currentRuns.set(run.id, next.value);
    });

  const modelSelectionFor = (run: AgentWorkflowRun, index: number) =>
    Effect.gen(function* () {
      const step = run.steps[index];
      if (!step) return Option.none();
      const project = yield* snapshots.getProjectShellById(run.projectId);
      if (Option.isNone(project)) return Option.none();
      if (step.providerInstanceId && step.model) {
        return Option.some({ instanceId: step.providerInstanceId, model: step.model });
      }
      return Option.fromNullishOr(project.value.defaultModelSelection);
    });

  const ensureThreadAndTurn = (run: AgentWorkflowRun, index: number) =>
    Effect.gen(function* () {
      const step = run.steps[index];
      if (!step) return;
      if (!step.threadId || !step.startedAt) {
        yield* failStep(run, step.id, "The workflow step has no durable thread identity.");
        return;
      }
      const modelSelection = yield* modelSelectionFor(run, index);
      if (Option.isNone(modelSelection)) {
        yield* failStep(run, step.id, "No provider and model are available for this agent.");
        return;
      }
      const existingThread = yield* snapshots.getThreadShellById(step.threadId);
      if (Option.isNone(existingThread)) {
        const title = `${run.workflowName}: ${step.name}`.slice(0, 120);
        yield* engine.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`workflow-run:${run.id}:${step.id}:create`),
          threadId: step.threadId,
          projectId: run.projectId,
          title,
          modelSelection: modelSelection.value,
          runtimeMode: DEFAULT_RUNTIME_MODE,
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          agentProfileId: step.agentProfileId,
          agentInstructions: step.agentInstructions,
          createdAt: step.startedAt,
        });
      }

      const threadDetail = yield* snapshots.getThreadDetailSnapshot(step.threadId);
      if (Option.isNone(threadDetail)) {
        yield* failStep(run, step.id, "The workflow step thread could not be loaded.");
        return;
      }
      const thread = threadDetail.value.thread;
      if (thread.latestTurn) {
        if (thread.latestTurn.state === "completed" || thread.latestTurn.state === "error") {
          yield* finishStepFromThread(run, index, thread);
        } else if (thread.latestTurn.state === "interrupted") {
          yield* failStep(run, step.id, "The workflow step turn was interrupted.");
        }
        return;
      }

      const previousOutput = index > 0 ? run.steps[index - 1]?.output : undefined;
      const text = previousOutput
        ? `${step.task}\n\nResult from the previous step:\n${previousOutput}`
        : step.task;
      yield* engine.dispatch({
        type: "thread.turn.start",
        commandId: CommandId.make(`workflow-run:${run.id}:${step.id}:turn`),
        threadId: step.threadId,
        message: {
          messageId: MessageId.make(`workflow-run:${run.id}:${step.id}:message`),
          role: "user",
          text,
          attachments: [],
        },
        modelSelection: modelSelection.value,
        runtimeMode: DEFAULT_RUNTIME_MODE,
        interactionMode: "default",
        titleSeed: `${run.workflowName}: ${step.name}`.slice(0, 120),
        createdAt: step.startedAt,
      });
    });

  const processRun = (inputRun: AgentWorkflowRun) =>
    Effect.gen(function* () {
      let run = currentRuns.get(inputRun.id) ?? inputRun;
      currentRuns.set(run.id, run);
      if (isTerminal(run)) return;
      if (run.status === "queued") {
        const at = yield* timestamp;
        const started = yield* transition(run, { type: "run.started", at });
        if (Option.isNone(started)) return;
        run = started.value;
      }
      if (run.currentStepIndex === null) return;
      const index = run.currentStepIndex;
      const step = run.steps[index];
      if (!step) return;
      if (step.status === "pending") {
        const at = yield* timestamp;
        const started = yield* transition(run, {
          type: "step.started",
          stepId: step.id,
          threadId: threadIdForStep(run.id, step.id),
          at,
        });
        if (Option.isNone(started)) return;
        run = started.value;
      }
      yield* ensureThreadAndTurn(run, index);
    });

  const finishStepFromThread = (
    run: AgentWorkflowRun,
    index: number,
    thread: AgentWorkflowRun extends never ? never : import("@lmcstools/core").OrchestrationThread,
  ) =>
    Effect.gen(function* () {
      const step = run.steps[index];
      if (!step) return;
      if (thread.latestTurn?.state === "error") {
        yield* failStep(run, step.id, "The provider reported an error in this workflow step.");
        return;
      }
      const assistantMessage = thread.messages.find(
        (message) => message.id === thread.latestTurn?.assistantMessageId,
      );
      const at = yield* timestamp;
      const next = yield* transition(run, {
        type: "step.succeeded",
        stepId: step.id,
        ...(assistantMessage ? { output: assistantMessage.text.slice(0, 32_000) } : {}),
        at,
      });
      if (Option.isSome(next)) yield* processRun(next.value);
    });

  const processThreadSettled = (event: Extract<OrchestrationEvent, { type: "thread.settled" }>) =>
    Effect.gen(function* () {
      for (const run of currentRuns.values()) {
        if (run.status !== "running" || run.currentStepIndex === null) continue;
        const index = run.currentStepIndex;
        const step = run.steps[index];
        if (step?.threadId !== event.payload.threadId) continue;
        const detail = yield* snapshots.getThreadDetailSnapshot(event.payload.threadId);
        if (Option.isSome(detail)) yield* finishStepFromThread(run, index, detail.value.thread);
        return;
      }
    });

  const worker = yield* makeDrainableWorker((event: OrchestrationEvent) =>
    Effect.gen(function* () {
      if (event.type === "agent.workflow-run.created") {
        yield* processRun(event.payload);
      } else if (event.type === "thread.settled") {
        yield* processThreadSettled(event);
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logError("workflow run worker failed", {
              eventType: event.type,
              cause: Cause.pretty(cause),
            }),
      ),
    ),
  );

  const recover = Effect.gen(function* () {
    const projects = yield* snapshots.getProjectShells();
    const headSequence = yield* engine.latestSequence;
    for (const project of projects) {
      let cursor = 0;
      const latest = new Map<string, AgentWorkflowRun>();
      while (cursor < headSequence) {
        const page = yield* Stream.runCollect(
          engine.readProjectEvents({
            projectId: project.id,
            fromSequenceExclusive: cursor,
            toSequenceInclusive: headSequence,
            limit: 500,
          }),
        );
        if (page.length === 0) break;
        for (const event of page) {
          if (
            event.type === "agent.workflow-run.created" ||
            event.type === "agent.workflow-run.updated"
          ) {
            latest.set(event.payload.id, event.payload);
          }
        }
        cursor = page.at(-1)!.sequence;
        if (page.length < 500) break;
      }
      for (const run of latest.values()) {
        if (isTerminal(run)) continue;
        currentRuns.set(run.id, run);
        yield* worker.enqueue({
          type: "agent.workflow-run.created",
          sequence: 0,
          eventId: EventId.make(`workflow-run-recovery:${run.id}`),
          aggregateKind: "project",
          aggregateId: run.projectId,
          occurredAt: run.updatedAt,
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          payload: run,
        } as const);
      }
    }
  });

  const processDomainEvent = (event: OrchestrationEvent) => {
    if (event.type === "agent.workflow-run.created") {
      currentRuns.set(event.payload.id, event.payload);
      return worker.enqueue(event);
    }
    if (event.type === "agent.workflow-run.updated") {
      currentRuns.set(event.payload.id, event.payload);
      return Effect.void;
    }
    if (event.type === "thread.settled") return worker.enqueue(event);
    return Effect.void;
  };

  const start: AgentWorkflowRunReactorShape["start"] = Effect.fn("startAgentWorkflowRuns")(
    function* () {
      const events = yield* engine.subscribeDomainEvents;
      yield* Effect.forkScoped(Stream.runForEach(events, processDomainEvent));
      yield* recover;
    },
  );

  return { start, drain: worker.drain } satisfies AgentWorkflowRunReactorShape;
});

export const AgentWorkflowRunReactorLive = Layer.effect(
  AgentWorkflowRunReactor,
  makeAgentWorkflowRunReactor,
);
