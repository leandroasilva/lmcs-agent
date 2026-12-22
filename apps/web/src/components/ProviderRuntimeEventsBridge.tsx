import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@lmcstools/core";
import { AsyncResult } from "effect/unstable/reactivity";
import { useEffect } from "react";
import { providerRuntimeEvents } from "~/state/providerRuntimeEvents";
import { usePrimaryEnvironmentId } from "~/state/environments";

/** Bridge the primary environment's provider events to existing DOM consumers. */
export function ProviderRuntimeEventsBridge() {
  const environmentId = usePrimaryEnvironmentId();
  if (environmentId === null) return null;
  return <PrimaryEnvironmentProviderRuntimeEventsBridge environmentId={environmentId} />;
}

function PrimaryEnvironmentProviderRuntimeEventsBridge(props: { environmentId: EnvironmentId }) {
  const eventResult = useAtomValue(
    providerRuntimeEvents({ environmentId: props.environmentId, input: {} }),
  );

  useEffect(() => {
    if (!AsyncResult.isSuccess(eventResult)) return;
    window.dispatchEvent(
      new CustomEvent("provider-runtime-event", {
        detail: eventResult.value,
      }),
    );
  }, [eventResult]);

  return null;
}
