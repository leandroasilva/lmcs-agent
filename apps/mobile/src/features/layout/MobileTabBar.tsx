import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppText } from "../../components/AppText";
import { SymbolView } from "../../components/AppSymbol";
import { useAdaptiveWorkspaceLayout } from "./AdaptiveWorkspaceLayout";

export type MobileTab = "chats" | "files" | "context" | "agents" | "settings";

export function MobileTabBar(props: {
  readonly active: MobileTab;
  readonly thread: { readonly environmentId: string; readonly threadId: string } | null;
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { togglePrimarySidebar, toggleMobileContext, mobileContextOpen } =
    useAdaptiveWorkspaceLayout();
  const tabs = [
    {
      id: "chats" as const,
      label: t("mobile.tabs.chats"),
      icon: "text.bubble" as const,
      onPress: () => {
        if (props.thread !== null) togglePrimarySidebar();
        else navigation.navigate("Home");
      },
    },
    {
      id: "files" as const,
      label: t("mobile.tabs.files"),
      icon: "folder" as const,
      onPress: () => {
        if (props.thread) {
          if (mobileContextOpen) toggleMobileContext();
          navigation.navigate("ThreadFiles", props.thread);
        }
      },
    },
    {
      id: "context" as const,
      label: t("mobile.tabs.context"),
      icon: "info.circle" as const,
      onPress: toggleMobileContext,
    },
    {
      id: "agents" as const,
      label: t("mobile.tabs.agents"),
      icon: { ios: "brain", android: "auto_awesome" } as const,
      onPress: () => {
        if (mobileContextOpen) toggleMobileContext();
        navigation.navigate("Agents");
      },
    },
    {
      id: "settings" as const,
      label: t("mobile.tabs.settings"),
      icon: "gearshape" as const,
      onPress: () => {
        if (mobileContextOpen) toggleMobileContext();
        navigation.navigate("SettingsSheet", {
          screen: "SettingsContent",
          params: { screen: "Settings" },
        });
      },
    },
  ];

  return (
    <View
      testID="mobile-primary-tab-bar"
      className="flex-row border-t border-border bg-drawer px-3 pt-2"
      style={{ paddingBottom: Math.max(insets.bottom, 8) }}
    >
      {tabs.map((tab) => {
        const active = (mobileContextOpen ? "context" : props.active) === tab.id;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityState={{
              selected: active,
              disabled: (tab.id === "files" || tab.id === "context") && props.thread === null,
            }}
            accessibilityLabel={tab.label}
            className="flex-1 items-center justify-center gap-1 py-1"
            disabled={(tab.id === "files" || tab.id === "context") && props.thread === null}
            onPress={tab.onPress}
          >
            <SymbolView
              name={tab.icon}
              size={20}
              tintColorClassName={active ? "accent-icon" : "accent-foreground-muted"}
            />
            <AppText
              className={
                active ? "text-xs font-semibold text-accent" : "text-xs text-foreground-muted"
              }
            >
              {tab.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
