import {
  AgentWorkflowRun,
  CommandId,
  DEFAULT_RUNTIME_MODE,
  MessageId,
  ThreadId,
  type OrchestrationThread,
  applyAgentWorkflowRunEvent,
  parseAgentWorkflowVerification,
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
import type * as PlatformError from "effect/PlatformError";
import type * as Scope from "effect/Scope";

import { makeDrainableWorker } from "@lmcstools/core/DrainableWorker";
import { OrchestrationEngineService } from "./Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "./Services/ProjectionSnapshotQuery.ts";
import type { OrchestrationDispatchError } from "./Errors.ts";
import type { ProjectionRepositoryError } from "../persistence/Errors.ts";

export interface AgentWorkflowRunReactorShape {
  readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  readonly drain: Effect.Effect<void>;
}

export class AgentWorkflowRunReactor extends Context.Service<
  AgentWorkflowRunReactor,
  AgentWorkflowRunReactorShape
>()("lmcs/orchestration/AgentWorkflowRunReactor") {}

const isTerminal = (run: AgentWorkflowRun) =>
  run.status === "succeeded" || run.status === "failed" || run.status === "cancelled";

const threadIdForStep = (runId: string, stepId: string) =>
  ThreadId.make(`workflow-run:${runId}:${stepId}`);

export function buildAgentWorkflowStepPrompt(input: {
  readonly task: string;
  readonly request?: string | undefined;
  readonly role?: AgentWorkflowRun["steps"][number]["role"];
  readonly previousOutput?: string | undefined;
  readonly priorFeedback?: string | undefined;
  readonly executionOutput?: string | undefined;
}): string {
  const text = [
    input.task,
    input.request ? `User request:\n${input.request}` : undefined,
    input.previousOutput ? `Result from the previous step:\n${input.previousOutput}` : undefined,
  ]
    .filter((part): part is string => Boolean(part))
    .join("\n\n");
  const verifyContext =
    input.role === "verify"
      ? `\n\nReturn exactly one JSON object: {"decision":"approved"} or {"decision":"changes-requested","feedback":"..."}.\nExecution result:\n${input.executionOutput ?? input.previousOutput ?? "No execution result was recorded."}`
      : "";
  return `${text}${input.priorFeedback ? `\n\nVerifier feedback:\n${input.priorFeedback}` : ""}${verifyContext}`;
}

const makeAgentWorkflowRunReactor = Effect.gen(function* () {
  const engine = yield* OrchestrationEngineService;
  const snapshots = yield* ProjectionSnapshotQuery;
  const crypto = yield* Crypto.Crypto;
  const currentRuns = new Map<string, AgentWorkflowRun>();
  type WorkItem =
    | { readonly type: "run"; readonly run: AgentWorkflowRun }
    | {
        readonly type: "thread.finished";
        readonly threadId: ThreadId;
      };
  let offerWork: ((item: WorkItem) => Effect.Effect<void>) | null = null;
  const offer = (item: WorkItem) => offerWork?.(item) ?? Effect.void;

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
      if (step.modelSelection) return Option.some(step.modelSelection);
      const project = yield* snapshots.getProjectShellById(run.projectId);
      if (Option.isNone(project)) return Option.none();
      if (step.modelSelection) return Option.some(step.modelSelection);
      if (step.providerInstanceId && step.model) {
        return Option.some({ instanceId: step.providerInstanceId, model: step.model });
      }
      return Option.fromNullishOr(project.value.defaultModelSelection);
    });

  const ensureThreadAndTurn = (run: AgentWorkflowRun, index: number) =>
    Effect.gen(function* () {
      const step = run.steps[index];
      if (!step) return Option.none<AgentWorkflowRun>();
      if (!step.threadId || !step.startedAt) {
        yield* failStep(run, step.id, "The workflow step has no durable thread identity.");
        return Option.none<AgentWorkflowRun>();
      }
      const modelSelection = yield* modelSelectionFor(run, index);
      if (Option.isNone(modelSelection)) {
        yield* failStep(run, step.id, "No provider and model are available for this agent.");
        return Option.none<AgentWorkflowRun>();
      }
      const threadId = ThreadId.make(step.threadId);
      const existingThread = yield* snapshots.getThreadShellById(threadId);
      if (Option.isNone(existingThread)) {
        const title = `${run.workflowName}: ${step.name}`.slice(0, 120);
        yield* engine.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`workflow-run:${run.id}:${step.id}:create`),
          threadId,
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

      const threadDetail = yield* snapshots.getThreadDetailSnapshot(threadId);
      if (Option.isNone(threadDetail)) {
        yield* failStep(run, step.id, "The workflow step thread could not be loaded.");
        return Option.none<AgentWorkflowRun>();
      }
      const thread = threadDetail.value.thread;
      const retryingExecute =
        step.role === "execute" && (run.verificationRetries ?? 0) > 0 && step.status === "running";
      if (thread.latestTurn && !retryingExecute) {
        if (thread.latestTurn.state === "completed" || thread.latestTurn.state === "error") {
          return yield* finishStepFromThread(run, index, thread);
        } else if (thread.latestTurn.state === "interrupted") {
          yield* failStep(run, step.id, "The workflow step turn was interrupted.");
        }
        return Option.none<AgentWorkflowRun>();
      }

      const previousOutput = index > 0 ? run.steps[index - 1]?.output : undefined;
      const priorFeedback =
        step.role === "execute"
          ? [...run.steps]
              .reverse()
              .find(
                (candidate) =>
                  candidate.role === "verify" && candidate.verification === "changes-requested",
              )?.output
          : undefined;
      const executeOutput = run.steps.find((candidate) => candidate.role === "execute")?.output;
      yield* engine.dispatch({
        type: "thread.turn.start",
        commandId: CommandId.make(
          `workflow-run:${run.id}:${step.id}:${run.verificationRetries ?? 0}:turn`,
        ),
        threadId,
        message: {
          messageId: MessageId.make(
            `workflow-run:${run.id}:${step.id}:${run.verificationRetries ?? 0}:message`,
          ),
          role: "user",
          text: buildAgentWorkflowStepPrompt({
            task: step.task,
            request: run.request,
            role: step.role,
            previousOutput,
            priorFeedback,
            executionOutput: executeOutput,
          }),
          attachments: [],
        },
        modelSelection: modelSelection.value,
        runtimeMode: DEFAULT_RUNTIME_MODE,
        interactionMode: "default",
        titleSeed: `${run.workflowName}: ${step.name}`.slice(0, 120),
        createdAt: step.startedAt,
      });
      return Option.none<AgentWorkflowRun>();
    });

  const processRun = (inputRun: AgentWorkflowRun) =>
    Effect.gen(function* () {
      let run = currentRuns.get(inputRun.id) ?? inputRun;
      currentRuns.set(run.id, run);
      if (isTerminal(run)) return Option.none<AgentWorkflowRun>();
      if (run.status === "queued") {
        const at = yield* timestamp;
        const started = yield* transition(run, { type: "run.started", at });
        if (Option.isNone(started)) return Option.none<AgentWorkflowRun>();
        run = started.value;
      }
      if (run.currentStepIndex === null) return Option.none<AgentWorkflowRun>();
      const index = run.currentStepIndex;
      const step = run.steps[index];
      if (!step) return Option.none<AgentWorkflowRun>();
      if (step.status === "pending") {
        const at = yield* timestamp;
        const started = yield* transition(run, {
          type: "step.started",
          stepId: step.id,
          threadId:
            step.role === "execute" && step.threadId
              ? ThreadId.make(step.threadId)
              : threadIdForStep(run.id, `${step.id}:${run.verificationRetries ?? 0}`),
          at,
        });
        if (Option.isNone(started)) return Option.none<AgentWorkflowRun>();
        run = started.value;
      }
      return yield* ensureThreadAndTurn(run, index);
    });

  const finishStepFromThread = (
    run: AgentWorkflowRun,
    index: number,
    thread: OrchestrationThread,
  ): Effect.Effect<
    Option.Option<AgentWorkflowRun>,
    ProjectionRepositoryError | OrchestrationDispatchError | PlatformError.PlatformError,
    never
  > =>
    Effect.gen(function* () {
      const step = run.steps[index];
      if (!step) return Option.none<AgentWorkflowRun>();
      if (thread.latestTurn?.state !== "completed" && thread.latestTurn?.state !== "error") {
        return Option.none<AgentWorkflowRun>();
      }
      if (thread.latestTurn.state === "error") {
        yield* failStep(run, step.id, "The provider reported an error in this workflow step.");
        return Option.none<AgentWorkflowRun>();
      }
      const assistantMessage = thread.messages.find(
        (message) => message.id === thread.latestTurn?.assistantMessageId,
      );
      const at = yield* timestamp;
      const output = assistantMessage?.text.slice(0, 32_000);
      const verificationResult =
        step.role === "verify" && output ? parseAgentWorkflowVerification(output) : undefined;
      const verification = verificationResult?.decision;
      if (step.role === "verify" && verification === undefined) {
        yield* failStep(run, step.id, "The verifier did not return a valid approval decision.");
        return Option.none<AgentWorkflowRun>();
      }
      const next = yield* transition(run, {
        type: "step.succeeded",
        stepId: step.id,
        ...(verificationResult?.decision === "changes-requested"
          ? { output: verificationResult.feedback }
          : output
            ? { output }
            : {}),
        ...(verification ? { verification } : {}),
        at,
      });
      return next;
    });

  const processThreadFinished = (threadId: ThreadId) =>
    Effect.gen(function* () {
      for (const run of currentRuns.values()) {
        if (run.status !== "running" || run.currentStepIndex === null) continue;
        const index = run.currentStepIndex;
        const step = run.steps[index];
        if (step?.threadId !== threadId) continue;
        const detail = yield* snapshots.getThreadDetailSnapshot(threadId);
        if (Option.isSome(detail)) {
          const next = yield* finishStepFromThread(run, index, detail.value.thread);
          if (Option.isSome(next)) yield* offer({ type: "run", run: next.value });
        }
        return;
      }
    });

  const enqueueRun = (run: AgentWorkflowRun) => offer({ type: "run", run });

  const worker = yield* makeDrainableWorker((item: WorkItem) =>
    Effect.gen(function* () {
      if (item.type === "run") {
        const next = yield* processRun(item.run);
        if (Option.isSome(next)) yield* offer({ type: "run", run: next.value });
      } else {
        yield* processThreadFinished(item.threadId);
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logError("workflow run worker failed", {
              eventType: item.type,
              cause: Cause.pretty(cause),
            }),
      ),
    ),
  );
  offerWork = worker.enqueue;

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
        const latestKnown = currentRuns.get(run.id) ?? run;
        currentRuns.set(run.id, latestKnown);
        yield* enqueueRun(latestKnown);
      }
    }
  });

  const processDomainEvent = (event: OrchestrationEvent) => {
    if (event.type === "agent.workflow-run.created") {
      currentRuns.set(event.payload.id, event.payload);
      return enqueueRun(event.payload);
    }
    if (event.type === "agent.workflow-run.updated") {
      currentRuns.set(event.payload.id, event.payload);
      return Effect.void;
    }
    if (
      event.type === "thread.settled" ||
      event.type === "thread.turn-diff-completed" ||
      event.type === "thread.session-set"
    ) {
      return offer({ type: "thread.finished", threadId: event.payload.threadId });
    }
    return Effect.void;
  };

  const start: AgentWorkflowRunReactorShape["start"] = Effect.fn("startAgentWorkflowRuns")(
    function* () {
      const events = yield* engine.subscribeDomainEvents;
      yield* Effect.forkScoped(
        Stream.runForEach(events, processDomainEvent).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.logError("workflow run event subscription failed", {
                  cause: Cause.pretty(cause),
                }),
          ),
        ),
      );
      yield* recover.pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logError("workflow run recovery failed", { cause: Cause.pretty(cause) }),
        ),
      );
    },
  );

  return { start, drain: worker.drain } satisfies AgentWorkflowRunReactorShape;
});

export const AgentWorkflowRunReactorLive = Layer.effect(
  AgentWorkflowRunReactor,
  makeAgentWorkflowRunReactor,
);
