import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { EnvironmentId, type QueueConnection, type QueueResource } from "@lmcstools/core";
import { useAtomCommand } from "../../state/use-atom-command";
import { queueEnvironment } from "../../state/queue";
import { ScreenHeader } from "../../components/ScreenHeader";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";

type QueueRouteProps = StaticScreenProps<{ environmentId: string; projectId: string }>;

export function QueueRouteScreen(props: QueueRouteProps) {
  const { environmentId, projectId } = props.route.params;
  const navigation = useNavigation();
  const scopedEnvironmentId = EnvironmentId.make(environmentId);
  const [connections, setConnections] = useState<ReadonlyArray<QueueConnection>>([]);
  const [selected, setSelected] = useState<QueueConnection | null>(null);
  const [resources, setResources] = useState<ReadonlyArray<QueueResource>>([]);
  const [status, setStatus] = useState("Loading connections");
  const list = useAtomCommand(queueEnvironment.listConnections, { reportFailure: false });
  const inspect = useAtomCommand(queueEnvironment.listResources, { reportFailure: false });
  const load = useCallback(async () => {
    const result = await list({ environmentId: scopedEnvironmentId, input: { projectId } });
    if (result._tag === "Success") {
      setConnections(result.value);
      if (!selected && result.value[0]) setSelected(result.value[0]);
      setStatus(`${result.value.length} saved connections`);
    } else setStatus("Could not load Queue connections");
  }, [scopedEnvironmentId, list, projectId, selected]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    const refresh = async () => {
      const result = await inspect({
        environmentId: scopedEnvironmentId,
        input: { projectId, connectionId: selected.id },
      });
      if (!active) return;
      if (result._tag === "Success") {
        setResources(result.value);
        setStatus(`${result.value.length} resources`);
      } else setStatus("Could not inspect broker");
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [scopedEnvironmentId, inspect, projectId, selected]);
  return (
    <View className="flex-1 bg-screen">
      <ScreenHeader title="Queue" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerClassName="gap-3 p-4">
        <Text className="text-sm text-muted-foreground">
          Monitoring runs on the connected desktop server.
        </Text>
        {connections.map((connection) => (
          <Pressable
            key={connection.id}
            onPress={() => setSelected(connection)}
            className={`rounded-xl border p-3 ${selected?.id === connection.id ? "border-primary bg-card" : "border-border"}`}
          >
            <Text className="font-t3-semibold text-foreground">{connection.name}</Text>
            <Text className="text-xs text-muted-foreground">
              {connection.broker} · {connection.host}:{connection.port}
            </Text>
          </Pressable>
        ))}
        {connections.length === 0 && (
          <Text className="rounded-xl border border-border p-4 text-sm text-muted-foreground">
            Add Queue connections from the desktop or web client.
          </Text>
        )}
        <Pressable
          onPress={() =>
            void (selected
              ? inspect({
                  environmentId: scopedEnvironmentId,
                  input: { projectId, connectionId: selected.id },
                }).then((result) => {
                  if (result._tag === "Success") {
                    setResources(result.value);
                    setStatus(`${result.value.length} resources`);
                  }
                })
              : load())
          }
          className="self-start rounded-lg bg-card px-3 py-2"
        >
          <Text className="text-sm text-foreground">Refresh</Text>
        </Pressable>
        <Text className="text-xs text-muted-foreground">{status}</Text>
        {resources.map((resource, index) => (
          <View
            key={`${resource.kind}:${resource.parent}:${resource.name}:${index}`}
            className="rounded-xl border border-border p-3"
          >
            <Text className="text-xs uppercase text-muted-foreground">{resource.kind}</Text>
            <Text className="font-t3-semibold text-foreground">
              {resource.parent ? `${resource.parent} / ` : ""}
              {resource.name}
            </Text>
            {resource.kind === "queue" && (
              <Text className="mt-1 text-xs text-muted-foreground">
                {resource.readyCount ?? 0} ready · {resource.unackedCount ?? 0} unacked ·{" "}
                {resource.consumers ?? 0} consumers
              </Text>
            )}
            {resource.lag !== undefined && (
              <Text className="mt-1 text-xs text-muted-foreground">Lag {resource.lag}</Text>
            )}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
