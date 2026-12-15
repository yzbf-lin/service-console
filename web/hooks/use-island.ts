"use client";

import { useCallback, useEffect, useRef } from "react";

import type { ServiceConsoleApiClient } from "@/lib/api-client";
import type { IslandPreferencesPatch, ViewId } from "@/lib/types";
import { useIslandStore } from "@/stores/island-store";

interface UseIslandOptions {
  api: ServiceConsoleApiClient;
  enabled?: boolean;
  onError?: (title: string, message: string) => void;
}

export function useIsland({ api, enabled = true, onError }: UseIslandOptions) {
  const desktopSupported = useIslandStore((state) => state.desktopSupported);
  const active = useIslandStore((state) => state.active);
  const expanded = useIslandStore((state) => state.expanded);
  const jenkinsEnabled = useIslandStore((state) => state.jenkinsEnabled);
  const preferences = useIslandStore((state) => state.preferences);
  const loaded = useIslandStore((state) => state.loaded);
  const settingsNavigationRequest = useIslandStore((state) => state.settingsNavigationRequest);
  const layoutQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (!enabled || typeof api.getIslandState !== "function") return;
    let cancelled = false;
    void api.getIslandState()
      .then((snapshot) => {
        if (!cancelled) useIslandStore.getState().applySnapshot(snapshot);
      })
      .catch(() => {
        // Offline controller or preview environment: retain safe defaults.
      });
    return () => {
      cancelled = true;
    };
  }, [api, enabled]);

  const setMode = useCallback(async (nextActive: boolean, restoreMain = false) => {
    useIslandStore.getState().setActiveLocal(nextActive);
    try {
      const snapshot = await api.setIslandMode(nextActive, restoreMain);
      useIslandStore.getState().applySnapshot(snapshot);
      return snapshot;
    } catch (error) {
      onError?.("灵动岛显示状态切换失败", error instanceof Error ? error.message : String(error));
      return null;
    }
  }, [api, onError]);

  const updatePreferences = useCallback(async (patch: IslandPreferencesPatch) => {
    const previous = useIslandStore.getState().preferences;
    const optimistic = { ...previous, ...patch };
    useIslandStore.getState().setPreferencesLocal(optimistic);
    try {
      const snapshot = await api.updateIslandPreferences(patch);
      useIslandStore.getState().applySnapshot(snapshot);
      return snapshot;
    } catch (error) {
      useIslandStore.getState().setPreferencesLocal(previous);
      onError?.("灵动岛偏好未保存", error instanceof Error ? error.message : String(error));
      return null;
    }
  }, [api, onError]);

  const setJenkinsEnabled = useCallback(async (nextEnabled: boolean) => {
    const previous = useIslandStore.getState().jenkinsEnabled;
    useIslandStore.getState().setJenkinsEnabledLocal(nextEnabled);
    try {
      const updated = await api.updateUiPreferences({ jenkins_enabled: nextEnabled });
      if (updated.island) {
        useIslandStore.getState().applySnapshot(updated.island);
      } else {
        useIslandStore.getState().setJenkinsEnabledLocal(updated.jenkins_enabled);
      }
      return updated.jenkins_enabled;
    } catch (error) {
      useIslandStore.getState().setJenkinsEnabledLocal(previous);
      onError?.("Jenkins 附属能力开关未保存", error instanceof Error ? error.message : String(error));
      return previous;
    }
  }, [api, onError]);

  const syncLayout = useCallback((
    nextExpanded: boolean,
    width: number,
    height: number,
    interactive?: boolean,
  ) => {
    useIslandStore.getState().setExpandedLocal(nextExpanded);
    if (!useIslandStore.getState().desktopSupported) return Promise.resolve(null);
    // Serialize layout RPCs strictly FIFO so a delayed collapse can never overtake a newer expand.
    const next = layoutQueueRef.current
      .catch(() => null)
      .then(async () => {
        try {
          const snapshot = await api.setIslandLayout(nextExpanded, width, height, interactive);
          useIslandStore.getState().applySnapshot(snapshot);
          return snapshot;
        } catch {
          return null;
        }
      });
    layoutQueueRef.current = next;
    return next;
  }, [api]);

  const startNativeDrag = useCallback(async () => {
    if (!useIslandStore.getState().desktopSupported) return null;
    try {
      return await api.startIslandDrag();
    } catch {
      return null;
    }
  }, [api]);

  const openSettings = useCallback(async (options?: { view?: ViewId | null; service?: string | null }) => {
    try {
      const snapshot = await api.openSettingsFromIsland(options);
      useIslandStore.getState().applySnapshot(snapshot);
      return snapshot;
    } catch (error) {
      onError?.("打开设置窗口失败", error instanceof Error ? error.message : String(error));
      return null;
    }
  }, [api, onError]);

  const openJenkins = useCallback(async () => {
    try {
      const snapshot = await api.openJenkinsFromIsland();
      useIslandStore.getState().applySnapshot(snapshot);
      return snapshot;
    } catch (error) {
      onError?.("打开 Jenkins 工作台失败", error instanceof Error ? error.message : String(error));
      return null;
    }
  }, [api, onError]);

  const quitApp = useCallback(async () => {
    if (typeof api.quitApp !== "function") return false;
    try {
      const result = await api.quitApp();
      return result.quitting;
    } catch (error) {
      onError?.("退出 Service Console 失败", error instanceof Error ? error.message : String(error));
      return false;
    }
  }, [api, onError]);

  const clearSettingsNavigationRequest = useCallback(() => {
    useIslandStore.getState().clearSettingsNavigationRequest();
  }, []);

  return {
    desktopSupported,
    active,
    expanded,
    jenkinsEnabled,
    preferences,
    loaded,
    settingsNavigationRequest,
    setMode,
    updatePreferences,
    setJenkinsEnabled,
    syncLayout,
    startNativeDrag,
    openSettings,
    openJenkins,
    quitApp,
    clearSettingsNavigationRequest,
  };
}
