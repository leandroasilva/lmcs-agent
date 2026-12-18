import * as Effect from "effect/Effect";
import * as HttpClient from "effect/unstable/http/HttpClient";
import * as HttpClientRequest from "effect/unstable/http/HttpClientRequest";
import * as HttpClientResponse from "effect/unstable/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

export type ApiFormat = "openai" | "anthropic";

export interface LocalLlmClientConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly apiFormat: ApiFormat;
}

export interface ChatMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string | ReadonlyArray<ContentPart>;
  readonly reasoningContent?: string;
  readonly toolCallId?: string;
  readonly toolCalls?: ReadonlyArray<ToolCall>;
}

export type ContentPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image_url"; readonly image_url: { readonly url: string } };

export interface ToolCall {
  readonly id: string;
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly arguments: string;
  };
}

export interface ToolDefinition {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: Record<string, unknown>;
  };
}

export interface ChatCompletionRequest {
  readonly signal?: AbortSignal;
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly tools?: ReadonlyArray<ToolDefinition>;
  readonly stream?: boolean;
  readonly temperature?: number;
  readonly maxTokens?: number;
}

export interface ChatCompletionDelta {
  readonly type: "text" | "reasoning" | "toolCallStart" | "toolCallDelta" | "toolCallEnd" | "done";
  readonly text?: string;
  readonly toolCall?: {
    readonly index: number;
    readonly id?: string;
    readonly name?: string;
    readonly arguments?: string;
  };
}

export interface ChatCompletionResponse {
  readonly content: string;
  readonly toolCalls: ReadonlyArray<ToolCall>;
}

export interface ModelInfo {
  readonly id: string;
  readonly object?: string;
}

const ModelListEntry = Schema.Struct({
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  object: Schema.optional(Schema.String),
});

const ModelListResponse = Schema.Struct({
  data: Schema.optional(Schema.Array(ModelListEntry)),
  models: Schema.optional(Schema.Array(ModelListEntry)),
});

function decodeModelListResponse(value: unknown): ReadonlyArray<ModelInfo> {
  const decoded = Schema.decodeUnknownOption(ModelListResponse)(value);
  if (Option.isNone(decoded)) throw new ModelListingUnsupportedError();
  const entries = decoded.value.data ?? decoded.value.models;
  if (entries === undefined) throw new ModelListingUnsupportedError();
  return entries.flatMap((entry) => {
    const id = (entry.id ?? entry.name)?.trim();
    return id ? [{ id, ...(entry.object === undefined ? {} : { object: entry.object }) }] : [];
  });
}

const DEFAULT_TIMEOUT_MS = 180_000;

export class ModelListingUnsupportedError extends Schema.TaggedError<ModelListingUnsupportedError>()(
  "ModelListingUnsupportedError",
  { message: Schema.String },
) {
  constructor() {
    super({ message: "The API endpoint does not provide a usable model listing." });
  }
}

class LocalLlmApiError extends Schema.TaggedError<LocalLlmApiError>()("LocalLlmApiError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

function apiRequestError(error: unknown, fallback: string): LocalLlmApiError {
  return new LocalLlmApiError({
    message: error instanceof Error ? error.message : fallback,
    ...(error === undefined ? {} : { cause: error }),
  });
}

function buildUrl(baseUrl: string, path: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  return `${base}${path}`;
}

function buildHeaders(apiKey: string, apiFormat: ApiFormat): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiFormat === "anthropic") headers["anthropic-version"] = "2023-06-01";
  if (apiKey.length > 0) {
    if (apiFormat === "anthropic") {
      headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }
  }
  return headers;
}

function buildOpenAiBody(
  config: LocalLlmClientConfig,
  request: ChatCompletionRequest,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages: request.messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.reasoningContent ? { reasoning_content: m.reasoningContent } : {}),
      ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
      ...(m.toolCalls ? { tool_calls: m.toolCalls } : {}),
    })),
  };
  if (request.stream) body.stream = true;
  if (request.temperature !== undefined) body.temperature = request.temperature;
  if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
  if (request.tools && request.tools.length > 0) body.tools = request.tools;
  return body;
}

function buildAnthropicBody(
  config: LocalLlmClientConfig,
  request: ChatCompletionRequest,
): Record<string, unknown> {
  const systemMessages = request.messages.filter((m) => m.role === "system");
  const nonSystemMessages = request.messages.filter((m) => m.role !== "system");
  const systemPrompt = systemMessages
    .map((m) => (typeof m.content === "string" ? m.content : ""))
    .join("\n");

  const body: Record<string, unknown> = {
    model: config.model,
    max_tokens: request.maxTokens ?? 4096,
    messages: nonSystemMessages.map((m) => {
      if (m.role === "tool" && m.toolCallId) {
        return {
          role: "user" as const,
          content: [
            {
              type: "tool_result" as const,
              tool_use_id: m.toolCallId,
              content: typeof m.content === "string" ? m.content : "",
            },
          ],
        };
      }
      if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: "assistant" as const,
          content: [
            ...(typeof m.content === "string" && m.content.length > 0
              ? [{ type: "text" as const, text: m.content }]
              : []),
            ...m.toolCalls.map((tc) => ({
              type: "tool_use" as const,
              id: tc.id,
              name: tc.function.name,
              input: JSON.parse(tc.function.arguments),
            })),
          ],
        };
      }
      const content =
        typeof m.content === "string"
          ? m.content
          : m.content.map((part) => {
              if (part.type === "text") return { type: "text", text: part.text };
              const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
                part.image_url.url,
              );
              if (!match) return { type: "text", text: "[Unsupported image data]" };
              return {
                type: "image",
                source: { type: "base64", media_type: match[1], data: match[2] },
              };
            });
      return {
        role: m.role === "tool" ? ("user" as const) : m.role,
        content,
      };
    }),
  };
  if (systemPrompt.length > 0) body.system = systemPrompt;
  if (request.stream) body.stream = true;
  if (request.temperature !== undefined) body.temperature = request.temperature;
  if (request.tools && request.tools.length > 0) {
    body.tools = request.tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }));
  }
  return body;
}

function getEndpointPath(apiFormat: ApiFormat): string {
  return apiFormat === "anthropic" ? "/v1/messages" : "/v1/chat/completions";
}

export function fetchModels(
  config: LocalLlmClientConfig,
): Effect.Effect<
  ReadonlyArray<ModelInfo>,
  LocalLlmApiError | ModelListingUnsupportedError,
  HttpClient.HttpClient
> {
  const request = HttpClientRequest.get(buildUrl(config.baseUrl, "/v1/models"), {
    signal: AbortSignal.timeout(10_000),
  }).pipe(HttpClientRequest.setHeaders(buildHeaders(config.apiKey, config.apiFormat)));
  return Effect.gen(function* () {
    const httpClient = yield* HttpClient.HttpClient;
    const response = yield* httpClient
      .execute(request)
      .pipe(Effect.mapError((error) => apiRequestError(error, "Failed to fetch models")));
    if (response.status < 200 || response.status >= 300) {
      const body = yield* response.text.pipe(Effect.catch(() => Effect.succeed("")));
      if ([404, 405, 501].includes(response.status))
        return yield* new ModelListingUnsupportedError();
      return yield* new LocalLlmApiError({
        message: `Failed to fetch models (${response.status}): ${body}`,
      });
    }
    const value = yield* response.json.pipe(
      Effect.mapError((error) => apiRequestError(error, "Failed to decode model list")),
    );
    try {
      return decodeModelListResponse(value);
    } catch (error) {
      return yield* apiRequestError(error, "Failed to decode model list");
    }
  }).pipe(Effect.timeout(`${10_000} millis`));
}

export function chatCompletion(
  config: LocalLlmClientConfig,
  request: ChatCompletionRequest,
): Effect.Effect<ChatCompletionResponse, LocalLlmApiError, HttpClient.HttpClient> {
  const url = buildUrl(config.baseUrl, getEndpointPath(config.apiFormat));
  const body =
    config.apiFormat === "anthropic"
      ? buildAnthropicBody(config, request)
      : buildOpenAiBody(config, request);

  const httpRequest = HttpClientRequest.post(url, {
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  }).pipe(
    HttpClientRequest.setHeaders(buildHeaders(config.apiKey, config.apiFormat)),
    HttpClientRequest.bodyJsonUnsafe(body),
  );
  return Effect.gen(function* () {
    const httpClient = yield* HttpClient.HttpClient;
    const response = yield* httpClient
      .execute(httpRequest)
      .pipe(Effect.mapError((error) => apiRequestError(error, "API request failed")));
    if (response.status < 200 || response.status >= 300) {
      const responseBody = yield* response.text.pipe(Effect.catch(() => Effect.succeed("")));
      return yield* new LocalLlmApiError({
        message: `API request failed (${response.status}): ${responseBody}`,
      });
    }
    const value = yield* response.json.pipe(
      Effect.mapError((error) => apiRequestError(error, "Failed to decode API response")),
    );
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return yield* new LocalLlmApiError({ message: "API response must be a JSON object" });
    }
    return parseCompletionResponse(value as Record<string, unknown>, config.apiFormat);
  }).pipe(Effect.timeout(`${DEFAULT_TIMEOUT_MS} millis`));
}

function parseCompletionResponse(
  response: Record<string, unknown>,
  apiFormat: ApiFormat,
): ChatCompletionResponse {
  if (apiFormat === "anthropic") {
    const content = response.content as Array<Record<string, unknown>> | undefined;
    const textParts: string[] = [];
    const toolCalls: ToolCall[] = [];
    if (content) {
      for (const part of content) {
        if (part.type === "text") {
          textParts.push(part.text as string);
        } else if (part.type === "tool_use") {
          toolCalls.push({
            id: part.id as string,
            type: "function",
            function: {
              name: part.name as string,
              arguments: JSON.stringify(part.input),
            },
          });
        }
      }
    }
    return { content: textParts.join(""), toolCalls };
  }

  const choices = response.choices as Array<Record<string, unknown>> | undefined;
  const message = choices?.[0]?.message as Record<string, unknown> | undefined;
  const content = (message?.content as string | null) ?? "";
  const rawToolCalls = message?.tool_calls as Array<Record<string, unknown>> | undefined;
  const toolCalls: ToolCall[] = (rawToolCalls ?? []).map((tc) => ({
    id: tc.id as string,
    type: "function" as const,
    function: {
      name: (tc.function as Record<string, unknown>).name as string,
      arguments: (tc.function as Record<string, unknown>).arguments as string,
    },
  }));
  return { content, toolCalls };
}

export function chatCompletionStream(
  config: LocalLlmClientConfig,
  request: ChatCompletionRequest,
): Stream.Stream<ChatCompletionDelta, LocalLlmApiError, HttpClient.HttpClient> {
  const url = buildUrl(config.baseUrl, getEndpointPath(config.apiFormat));
  const body =
    config.apiFormat === "anthropic"
      ? buildAnthropicBody(config, { ...request, stream: true })
      : buildOpenAiBody(config, { ...request, stream: true });

  const httpRequest = HttpClientRequest.post(url, {
    signal: request.signal,
  }).pipe(
    HttpClientRequest.setHeaders(buildHeaders(config.apiKey, config.apiFormat)),
    HttpClientRequest.bodyJsonUnsafe(body),
  );
  return Stream.unwrap(
    Effect.gen(function* () {
      const httpClient = yield* HttpClient.HttpClient;
      const response = httpClient.execute(httpRequest).pipe(
        Effect.timeout(`${DEFAULT_TIMEOUT_MS} millis`),
        Effect.mapError((error) => apiRequestError(error, "API request failed")),
      );
      const result = yield* response;
      if (result.status < 200 || result.status >= 300) {
        const responseBody = yield* result.text.pipe(Effect.catch(() => Effect.succeed("")));
        return Stream.fail(
          new LocalLlmApiError({
            message: `API request failed (${result.status}): ${responseBody}`,
          }),
        );
      }
      return HttpClientResponse.stream(Effect.succeed(result)).pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.takeUntil((line) => line.trim() === "data: [DONE]"),
        Stream.flatMap((line) => Stream.fromIterable(parseSseLine(line, config.apiFormat))),
        Stream.concat(Stream.succeed({ type: "done" } as const)),
        Stream.mapError((error) => apiRequestError(error, "API stream failed")),
      );
    }),
  );
}

function parseSseLine(line: string, apiFormat: ApiFormat): ChatCompletionDelta[] {
  const deltas: ChatCompletionDelta[] = [];

  if (apiFormat === "anthropic") {
    if (!line.startsWith("data:")) return deltas;
    const data = line.slice(5).trim();
    if (data === "[DONE]") return deltas;

    try {
      const event = JSON.parse(data) as Record<string, unknown>;
      switch (event.type) {
        case "content_block_delta": {
          const delta = event.delta as Record<string, unknown>;
          if (delta.type === "text_delta") {
            deltas.push({ type: "text", text: delta.text as string });
          } else if (delta.type === "input_json_delta") {
            deltas.push({
              type: "toolCallDelta",
              toolCall: {
                index: event.index as number,
                arguments: delta.partial_json as string,
              },
            });
          }
          break;
        }
        case "content_block_start": {
          const block = event.content_block as Record<string, unknown>;
          if (block.type === "tool_use") {
            deltas.push({
              type: "toolCallStart",
              toolCall: {
                index: event.index as number,
                id: block.id as string,
                name: block.name as string,
              },
            });
          }
          break;
        }
        case "content_block_stop": {
          deltas.push({
            type: "toolCallEnd",
            toolCall: { index: event.index as number },
          });
          break;
        }
      }
    } catch {
      // Skip malformed lines
    }
    return deltas;
  }

  // OpenAI format
  if (!line.startsWith("data:")) return deltas;
  const data = line.slice(5).trim();
  if (data === "[DONE]") return deltas;

  try {
    const chunk = JSON.parse(data) as Record<string, unknown>;
    const choices = chunk.choices as Array<Record<string, unknown>> | undefined;
    const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
    if (!delta) return deltas;
    if (typeof delta.reasoning_content === "string")
      deltas.push({ type: "reasoning", text: delta.reasoning_content });

    if (typeof delta.content === "string" && delta.content.length > 0) {
      deltas.push({ type: "text", text: delta.content });
    }

    const toolCalls = delta.tool_calls as Array<Record<string, unknown>> | undefined;
    if (toolCalls) {
      for (const tc of toolCalls) {
        const index = tc.index as number;
        const fn = tc.function as Record<string, unknown> | undefined;
        if (tc.id) {
          deltas.push({
            type: "toolCallStart",
            toolCall: {
              index,
              id: tc.id as string,
              ...(typeof fn?.name === "string" ? { name: fn.name } : {}),
            },
          });
        }
        if (fn?.arguments) {
          deltas.push({
            type: "toolCallDelta",
            toolCall: { index, arguments: fn.arguments as string },
          });
        }
      }
    }
  } catch {
    // Skip malformed lines
  }

  return deltas;
}
