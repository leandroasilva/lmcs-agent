import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/unstable/http/HttpRouter";

import * as DeviceRegistry from "../DeviceRegistry.ts";
import { registerDeviceRouteLayer } from "./http.ts";

it.effect("returns 400 for an invalid device registration payload", () =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(
        registerDeviceRouteLayer.pipe(
          Layer.provideMerge(DeviceRegistry.layer),
          Layer.provideMerge(NodeServices.layer),
        ),
        { disableLogger: true },
      ),
    ),
    ({ handler }) =>
      Effect.tryPromise(async () => {
        const response = await handler(
          new Request("http://127.0.0.1/api/devices", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: '{"deviceId":"phone-1","token":42}',
          }),
        );
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: "Bad Request" });
      }),
    ({ dispose }) => Effect.promise(dispose),
  ),
);
