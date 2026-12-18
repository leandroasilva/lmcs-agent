import { afterEach, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import { LocalLlmDriver, checkLocalLlmStatus } from "./LocalLlmDriver.ts";
import { BUILT_IN_DRIVERS } from "../builtInDrivers.ts";
afterEach(() => vi.unstubAllGlobals());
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
  const snapshot = await Effect.runPromise(
    checkLocalLlmStatus(settings, settings).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
    ),
  );
  expect(snapshot.models.map((model) => model.slug)).toEqual(["configured", "discovered"]);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("bad key", { status: 401 })));
  const failed = await Effect.runPromise(
    checkLocalLlmStatus(settings, settings).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, globalThis.fetch),
    ),
  );
  expect(failed).toBeDefined();
});
