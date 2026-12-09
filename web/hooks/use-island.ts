"use client";

import { useCallback, useEffect, useRef } from "react";

import type { ServiceConsoleApiClient } from "@/lib/api-client";
import type { IslandPreferencesPatch } from "@/lib/types";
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
  const preferences = useIslandStore((state) => state.preferences);
  const loaded = useIslandStore((state) => state.loaded);
  const focusedServiceRequest = useIslandStore((state) => state.focusedServiceRequest);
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

  const setMode = useCallback(async (nextActive: boolean, restoreMain = true) => {
    useIslandStore.getState().setActiveLocal(nextActive);
    try {
      const snapshot = await api.setIslandMode(nextActive, restoreMain);
      useIslandStore.getState().applySnapshot(snapshot);
      return snapshot;
    } catch (error) {
      onError?.("灵动岛模式切换失败", error instanceof Error ? error.message : String(error));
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

  const syncLayout = useCallback((nextExpanded: boolean, width: number, height: number) => {
    useIslandStore.getState().setExpandedLocal(nextExpanded);
    if (!useIslandStore.getState().desktopSupported) return Promise.resolve(null);
    // Serialize layout RPCs strictly FIFO so a delayed collapse can never overtake a newer expand.
    const next = layoutQueueRef.current
      .catch(() => null)
      .then(async () => {
        try {
          const snapshot = await api.setIslandLayout(nextExpanded, width, height);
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

  const openMain = useCallback(async (options?: { service?: string | null; keepIsland?: boolean }) => {
    if (!options?.keepIsland) {
      useIslandStore.getState().setActiveLocal(false);
    }
    try {
      const snapshot = await api.openMainFromIsland(options);
      useIslandStore.getState().applySnapshot(snapshot);
      return snapshot;
    } catch (error) {
      onError?.("打开主窗口失败", error instanceof Error ? error.message : String(error));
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

  const clearFocusServiceRequest = useCallback(() => {
    useIslandStore.getState().clearFocusServiceRequest();
  }, []);

  return {
    desktopSupported,
    active,
    expanded,
    preferences,
    loaded,
    focusedServiceRequest,
    setMode,
    updatePreferences,
    syncLayout,
    startNativeDrag,
    openMain,
    quitApp,
    clearFocusServiceRequest,
  };
}
