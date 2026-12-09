"use client";

import { useCallback, useEffect, useState } from "react";
import { MotionConfig } from "motion/react";

import { DynamicIsland } from "@/components/dynamic-island";
import { useIsland } from "@/hooks/use-island";
import { useServices } from "@/hooks/use-services";
import type { ServiceGroupAction, ServiceLifecycleAction } from "@/lib/types";

export default function IslandPage() {
  const [token] = useState(() => (
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("token") || ""
  ));

  useEffect(() => {
    document.documentElement.dataset.surface = "island";
    return () => {
      delete document.documentElement.dataset.surface;
    };
  }, []);

  const ignoreError = useCallback(() => undefined, []);
  const serviceState = useServices({
    token,
    enabled: true,
    includeLogs: false,
    pollIntervalMs: 20_000,
    onError: ignoreError,
  });
  const { runAction, runGroupAction } = serviceState;
  const island = useIsland({ api: serviceState.api, enabled: true });
  const { syncLayout, startNativeDrag, openMain, setMode, updatePreferences, quitApp } = island;

  const handleServiceAction = useCallback(async (name: string, action: ServiceLifecycleAction) => {
    try {
      await runAction(name, action);
    } catch {
      // Errors surface through service status snapshots and main app logs.
    }
  }, [runAction]);

  const handleGroupAction = useCallback(async (
    group: string,
    action: ServiceGroupAction,
    options?: { activeOnly?: boolean },
  ) => {
    try {
      await runGroupAction(group, action, options);
    } catch {
      // Partial failures reflect directly in individual service statuses.
    }
  }, [runGroupAction]);

  const handleLayoutChange = useCallback(
    (expanded: boolean, width: number, height: number) => syncLayout(expanded, width, height),
    [syncLayout],
  );

  const handleStartNativeDrag = useCallback(() => {
    void startNativeDrag();
  }, [startNativeDrag]);

  const handleOpenMain = useCallback((service?: string | null) => {
    void openMain({ service: service ?? null, keepIsland: false });
  }, [openMain]);

  const handleExitIsland = useCallback(() => {
    void setMode(false, true);
  }, [setMode]);

  const handleQuitApp = useCallback(() => quitApp(), [quitApp]);

  return (
    <MotionConfig reducedMotion="user">
      <DynamicIsland
        surface={island.desktopSupported ? "window" : "overlay"}
        desktopSupported={island.desktopSupported}
        active={island.active}
        services={serviceState.services}
        groups={serviceState.groups}
        busyServices={serviceState.busyServices}
        busyGroups={serviceState.busyGroups}
        socketStatus={serviceState.socketStatus}
        preferences={island.preferences}
        onServiceAction={handleServiceAction}
        onGroupAction={handleGroupAction}
        onUpdatePreferences={updatePreferences}
        onLayoutChange={handleLayoutChange}
        onStartNativeDrag={handleStartNativeDrag}
        onOpenMain={handleOpenMain}
        onExitIsland={handleExitIsland}
        onQuitApp={island.desktopSupported ? handleQuitApp : undefined}
      />
    </MotionConfig>
  );
}
