import { SymbolView } from "../../components/AppSymbol";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/AppText";
import { MaterialNewThreadButton } from "../../components/MaterialNewThreadButton";
import { MaterialFloatingActionButton } from "../../components/MaterialFloatingActionButton";
import { EmptyState } from "../../components/EmptyState";

export function WorkspaceEmptyDetail(props: {
  readonly onStartNewTask?: () => void;
  readonly onAddConnection?: () => void;
  readonly onAddProject?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View
      className={
        Platform.OS === "android"
          ? "flex-1 items-center justify-center px-10"
          : "flex-1 items-center justify-center bg-screen px-10"
      }
    >
      {props.onAddConnection ? (
        <View className="w-full max-w-[430px]">
          <EmptyState
            title={t("home.empty.noEnvironmentTitle")}
            detail={t("home.empty.noEnvironmentDetail")}
            actionLabel={t("home.empty.addEnvironment")}
            onAction={props.onAddConnection}
            variant="plain"
            action={
              Platform.OS === "android" ? (
                <MaterialFloatingActionButton
                  label={t("home.empty.addEnvironment")}
                  icon="plus"
                  variant="extended"
                  tone="primary"
                  onPress={props.onAddConnection}
                />
              ) : undefined
            }
          />
        </View>
      ) : props.onAddProject ? (
        <View className="w-full max-w-[430px]">
          <EmptyState
            title={t("home.empty.noProjectsTitle")}
            detail={t("home.empty.noProjectsDetail")}
            actionLabel={t("home.empty.addProject")}
            onAction={props.onAddProject}
            variant="plain"
            action={
              Platform.OS === "android" ? (
                <MaterialFloatingActionButton
                  label={t("home.empty.addProject")}
                  icon="plus"
                  variant="extended"
                  tone="primary"
                  onPress={props.onAddProject}
                />
              ) : undefined
            }
          />
        </View>
      ) : (
        <View className="max-w-[360px] items-center gap-3">
          <SymbolView
            name="sidebar.left"
            size={34}
            tintColorClassName="accent-icon-subtle"
            type="hierarchical"
          />
          <Text className="text-center text-xl font-t3-bold">
            {t("home.splitEmpty.selectThread")}
          </Text>
          <Text className="text-center text-base text-foreground-muted">
            {t("home.splitEmpty.selectThreadDetail")}
          </Text>
          {props.onStartNewTask ? (
            Platform.OS === "android" ? (
              <MaterialNewThreadButton extended className="mt-2" onPress={props.onStartNewTask} />
            ) : (
              <Pressable
                accessibilityRole="button"
                className="mt-2 flex-row items-center gap-2 rounded-full bg-primary px-5 py-3 active:opacity-70"
                onPress={props.onStartNewTask}
              >
                <Text className="text-base font-t3-bold text-primary-foreground">
                  {t("common.newTask")}
                </Text>
              </Pressable>
            )
          ) : null}
        </View>
      )}
    </View>
  );
}
