import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { make } from "./DeviceRegistry.ts";

it.effect("tracks device presence with Effect's testable clock", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_000);
    const registry = yield* make;
    const registered = yield* registry.registerDevice({
      deviceId: "phone-1",
      token: "token-1",
      name: "Phone",
      platform: "ios",
    });

    expect(registered.registeredAt).toBe(1_000);
    expect(registered.lastSeenAt).toBe(1_000);

    yield* TestClock.adjust("2 seconds");
    yield* registry.updateDevicePresence("phone-1");
    const refreshed = yield* registry.getDeviceByToken("token-1");

    expect(refreshed?.registeredAt).toBe(1_000);
    expect(refreshed?.lastSeenAt).toBe(3_000);

    yield* registry.unregisterDevice("phone-1");
    expect(yield* registry.getDevice("phone-1")).toBeNull();
  }).pipe(Effect.provide(TestClock.layer())),
);
