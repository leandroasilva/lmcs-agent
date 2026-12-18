import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import * as HttpClient from "effect/unstable/http/HttpClient";
import { chatCompletion, chatCompletionStream, fetchModels } from "./httpClient.ts";
const config = {
  baseUrl: "http://localhost:8080/v1/",
  apiKey: "secret",
  model: "test",
  apiFormat: "openai" as const,
};
afterEach(() => vi.unstubAllGlobals());
const run = <A, E>(program: (httpClient: HttpClient.HttpClient) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const httpClient = yield* HttpClient.HttpClient;
      return yield* program(httpClient);
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
    ),
  );
describe("local API transport", () => {
  it("normalizes /v1 and authenticates model discovery", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: [{ id: "test" }] }));
    vi.stubGlobal("fetch", fetch);
    expect(await run((httpClient) => fetchModels(httpClient, config))).toEqual([{ id: "test" }]);
    expect(fetch.mock.calls[0]?.[0]).toBeInstanceOf(URL);
    expect(String(fetch.mock.calls[0]?.[0])).toBe("http://localhost:8080/v1/models");
    expect(new Headers(fetch.mock.calls[0]?.[1].headers).get("Authorization")).toBe(
      "Bearer secret",
    );
  });
  it("discovers models from llama.cpp-style models lists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ models: [{ name: "local" }] })),
    );
    expect(await run((httpClient) => fetchModels(httpClient, config))).toEqual([{ id: "local" }]);
  });
  it("converts attached image data to Anthropic image blocks", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ content: [{ type: "text", text: "ok" }] }));
    vi.stubGlobal("fetch", fetch);
    await run((httpClient) =>
      chatCompletion(
        httpClient,
        { ...config, apiFormat: "anthropic" },
        {
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: "Describe this" },
                { type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=" } },
              ],
            },
          ],
        },
      ),
    );
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1].body));
    expect(body.messages[0].content[1]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "aGVsbG8=" },
    });
  });
  it("streams split UTF-8 and tool arguments, then terminates", async () => {
    const source =
      'data:{"choices":[{"delta":{"content":"olá"}}]}\r\n\r\ndata: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"one","function":{"name":"read_file","arguments":"{\\\"path\\\":"}}]}}]}\n\ndata: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\\"README.md\\\"}"}}]}}]}\n\ndata: [DONE]\n';
    const bytes = new TextEncoder().encode(source);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream({
            start(controller) {
              for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
              controller.close();
            },
          }),
        ),
      ),
    );
    const deltas = await run((httpClient) =>
      chatCompletionStream(httpClient, config, {
        messages: [{ role: "user", content: "hello" }],
      }).pipe(Stream.runCollect),
    );
    expect(
      deltas
        .filter((d) => d.type === "text")
        .map((d) => d.text)
        .join(""),
    ).toBe("olá");
    expect(
      deltas
        .filter((d) => d.type === "toolCallDelta")
        .map((d) => d.toolCall?.arguments)
        .join(""),
    ).toBe('{"path":"README.md"}');
  });
  it("propagates HTTP failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("invalid key", { status: 401 })));
    await expect(
      run((httpClient) =>
        chatCompletionStream(httpClient, config, { messages: [] }).pipe(Stream.runDrain),
      ),
    ).rejects.toThrow("401");
  });
});
