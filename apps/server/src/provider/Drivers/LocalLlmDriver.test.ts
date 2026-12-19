import { afterEach, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import * as HttpClient from "effect/unstable/http/HttpClient";
import { LocalLlmDriver, checkLocalLlmStatus } from "./LocalLlmDriver.ts";
import { BUILT_IN_DRIVERS } from "../builtInDrivers.ts";
afterEach(() => vi.unstubAllGlobals());
const runStatus = (settings: ReturnType<typeof LocalLlmDriver.defaultConfig>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const httpClient = yield* HttpClient.HttpClient;
      return yield* checkLocalLlmStatus(httpClient, settings, settings);
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
    ),
  );
it("registers an instantiable agent with disabled defaults", () => {
  expect(BUILT_IN_DRIVERS).toContain(LocalLlmDriver);
  expect(LocalLlmDriver.defaultConfig().enabled).toBe(false);
});
it("publishes discovered models and converts discovery errors into snapshots", async () => {
  const settings = { ...LocalLlmDriver.defaultConfig(), enabled: true, model: "configured" };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ data: [{ id: "discovered" }] })),
  );
  const snapshot = await runStatus(settings);
  expect(snapshot.models.map((model) => model.slug)).toEqual(["configured", "discovered"]);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("bad key", { status: 401 })));
  const failed = await runStatus(settings);
  expect(failed).toBeDefined();
});
