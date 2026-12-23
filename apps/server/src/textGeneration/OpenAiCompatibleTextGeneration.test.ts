import { describe, expect, it } from "vite-plus/test";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/unstable/http";
import { it as effectIt } from "@effect/vitest";

import { TextGenerationError } from "@lmcstools/core";

import {
  makeOpenAiCompatibleTextGeneration,
  resolveChatCompletionsUrl,
} from "./OpenAiCompatibleTextGeneration.ts";

describe("resolveChatCompletionsUrl", () => {
  it("appends the endpoint to an API root", () => {
    expect(resolveChatCompletionsUrl("https://api.deepseek.com/v1")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
  });

  it("completes a URL that stops at the chat collection", () => {
    expect(resolveChatCompletionsUrl("https://api.deepseek.com/v1/chat")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
  });

  it("keeps a pasted full endpoint", () => {
    expect(resolveChatCompletionsUrl("https://api.deepseek.com/v1/chat/completions")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
  });

  it("ignores trailing slashes and surrounding spaces", () => {
    expect(resolveChatCompletionsUrl("  https://api.deepseek.com/v1/ ")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
  });
});

describe("makeOpenAiCompatibleTextGeneration", () => {
  const config = {
    enabled: true,
    baseUrl: "https://llm.example/v1",
    apiKey: "secret",
    model: "local-model",
  };

  effectIt.effect("sends an authenticated chat request and decodes its structured content", () =>
    Effect.gen(function* () {
      const http = HttpClient.make((request) => {
        expect(request.url).toBe("https://llm.example/v1/chat/completions");
        expect(request.method).toBe("POST");
        expect(request.headers.authorization).toBe("Bearer secret");
        expect(request.body._tag).toBe("Uint8Array");
        if (request.body._tag === "Uint8Array") {
          const body = JSON.parse(new TextDecoder().decode(request.body.body));
          expect(body.model).toBe("local-model");
          expect(body.messages[0].role).toBe("user");
        }
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ choices: [{ message: { content: '{"branch":"feat/local-model"}' } }] }),
          ),
        );
      });
      const service = makeOpenAiCompatibleTextGeneration(config, http);
      const result = yield* service.generateBranchName({
        cwd: "/repo",
        message: "Add a local model",
        modelSelection: {} as never,
      });
      expect(result.branch).toBe("feature/feat/local-model");
    }),
  );

  effectIt.effect("returns a TextGenerationError for an invalid completion response", () =>
    Effect.gen(function* () {
      const http = HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({ nope: true }))),
      );
      const service = makeOpenAiCompatibleTextGeneration(config, http);
      const result = yield* service
        .generateBranchName({
          cwd: "/repo",
          message: "Add a local model",
          modelSelection: {} as never,
        })
        .pipe(Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure).toBeInstanceOf(TextGenerationError);
    }),
  );
});
