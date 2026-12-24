import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_LIVE_NOTIFICATION_PREFERENCES } from "@streamfusion/core/follows";

import type { NotificationPreferencePatch } from "../capabilities/notification-settings";
import { NotificationsSettingsView } from "../components/notifications-settings-panel";
import {
  composeNotificationSettingsView,
  mergeNotificationPreferences,
} from "../domain/notification-status";

vi.mock("react-native", () => ({
  Modal: "Modal",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  Text: "Text",
  View: "View",
  Switch: "Switch",
}));

vi.mock("@react-native-community/slider", () => ({
  default: "Slider",
}));

vi.mock("lucide-react-native", () => ({
  Check: "Check",
  ChevronDown: "ChevronDown",
}));

vi.mock("@mobile/design/haptics", () => ({
  selectionHaptic: vi.fn(async () => undefined),
}));

type ElementProps = Readonly<{
  children?: unknown;
  onPress?: () => void;
  onSelect?: (value: string | number) => void;
  testID?: string;
}>;
type Element = ReactElement<ElementProps>;

function descendants(node: unknown): readonly Element[] {
  if (Array.isArray(node)) return node.flatMap((child) => descendants(child));
  if (!isValidElement<ElementProps>(node)) return [];
  const element: Element = node;
  const rendered = renderFunction(element);
  if (rendered) return [element, ...descendants(rendered)];
  return [
    element,
    ...childNodes(element).flatMap((child) => descendants(child)),
  ];
}

function renderFunction(element: Element): unknown {
  const candidate = element.type as unknown;
  if (typeof candidate !== "function") return null;
  try {
    return (candidate as (props: ElementProps) => unknown)(element.props);
  } catch {
    return null;
  }
}

function childNodes(element: Element): readonly unknown[] {
  const children = element.props.children;
  return Array.isArray(children) ? children : [children];
}

function hasTestId(nodes: readonly Element[], testID: string): boolean {
  return nodes.some((node) => node.props.testID === testID);
}

function panelNodes(input: {
  readonly apiLevel: number;
  readonly onChange?: (patch: NotificationPreferencePatch) => void;
  readonly permission: "granted" | "denied";
}): readonly Element[] {
  return descendants(
    NotificationsSettingsView({
      onChange: input.onChange ?? (() => undefined),
      onOpenSettings: () => undefined,
      onRetry: () => undefined,
      view: composeNotificationSettingsView({
        apiLevel: input.apiLevel,
        network: "online",
        permission: input.permission,
        preferences: DEFAULT_LIVE_NOTIFICATION_PREFERENCES,
      }),
    }),
  );
}

// Guards: Notifications Settings expose contract testIDs and only show retry when posting is denied
describe("notifications settings panel", () => {
  it("renders guest notification controls and hides retry while posting is granted", () => {
    const toggled: string[] = [];
    const nodes = panelNodes({
      apiLevel: 30,
      onChange: (patch) => {
        toggled.push(Object.keys(patch)[0] ?? "");
      },
      permission: "granted",
    });
    expect(hasTestId(nodes, "panel-notifications")).toBe(true);
    expect(hasTestId(nodes, "android-notifications")).toBe(true);
    expect(hasTestId(nodes, "live-activity")).toBe(true);
    expect(hasTestId(nodes, "toast")).toBe(true);
    expect(hasTestId(nodes, "sound")).toBe(true);
    expect(hasTestId(nodes, "notify-twitch")).toBe(true);
    expect(hasTestId(nodes, "notify-kick")).toBe(true);
    expect(hasTestId(nodes, "notify-guest")).toBe(true);
    expect(hasTestId(nodes, "favorites-only")).toBe(true);
    expect(hasTestId(nodes, "restart-grace")).toBe(true);
    expect(hasTestId(nodes, "notifications-system-settings")).toBe(true);
    expect(hasTestId(nodes, "notifications-permission")).toBe(false);
    expect(hasTestId(nodes, "notifications-delivery")).toBe(true);
    expect(hasTestId(nodes, "notifications-lifecycle")).toBe(false);
    expect(hasTestId(nodes, "background-check-status")).toBe(true);
    expect(
      nodes
        .filter((node) => node.props.testID === "background-check-status")
        .at(-1)?.props.children,
    ).toBe("Checking phone background checks on this device.");
    expect(hasTestId(nodes, "favorites-only-effective")).toBe(false);
    expect(hasTestId(nodes, "notifications-retry")).toBe(false);
    nodes
      .find(
        (node) => node.props.testID === "notify-guest" && node.props.onPress,
      )
      ?.props.onPress?.();
    expect(toggled).toEqual(["guestFollows"]);
  });

  it("toggles Do Not Disturb and keeps it in saved preferences", () => {
    const patches: NotificationPreferencePatch[] = [];
    const nodes = panelNodes({
      apiLevel: 33,
      onChange: (patch) => {
        patches.push(patch);
      },
      permission: "granted",
    });
    nodes
      .find(
        (node) => node.props.testID === "do-not-disturb" && node.props.onPress,
      )
      ?.props.onPress?.();
    expect(patches).toEqual([{ doNotDisturb: true }]);
    expect(
      mergeNotificationPreferences(DEFAULT_LIVE_NOTIFICATION_PREFERENCES, {
        doNotDisturb: true,
      }).doNotDisturb,
    ).toBe(true);
  });

  it("shows retry when Android blocked posting", () => {
    const nodes = panelNodes({
      apiLevel: 33,
      permission: "denied",
    });
    expect(hasTestId(nodes, "notifications-retry")).toBe(true);
    expect(hasTestId(nodes, "notifications-permission")).toBe(true);
    expect(hasTestId(nodes, "notifications-delivery")).toBe(true);
    expect(hasTestId(nodes, "notifications-lifecycle")).toBe(false);
    expect(hasTestId(nodes, "background-check-status")).toBe(true);
    expect(
      nodes
        .filter((node) => node.props.testID === "background-check-status")
        .at(-1)?.props.children,
    ).toMatch(/Android blocked notification posting/);
  });
});
