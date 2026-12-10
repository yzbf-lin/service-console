"use client";

import { create } from "zustand";

import { normalizeIslandState } from "@/lib/api-client";
import { DEFAULT_ISLAND_PREFERENCES } from "@/lib/island-logic";
import type { IslandPreferences, IslandStateSnapshot, ViewId } from "@/lib/types";

export interface SettingsNavigationRequest {
  view: ViewId | null;
  service: string | null;
  nonce: number;
}

interface IslandStoreState {
  desktopSupported: boolean;
  active: boolean;
  expanded: boolean;
  jenkinsEnabled: boolean;
  preferences: IslandPreferences;
  loaded: boolean;
  settingsNavigationRequest: SettingsNavigationRequest | null;

  applySnapshot: (snapshot: unknown) => void;
  setActiveLocal: (active: boolean) => void;
  setExpandedLocal: (expanded: boolean) => void;
  setJenkinsEnabledLocal: (enabled: boolean) => void;
  setPreferencesLocal: (preferences: IslandPreferences) => void;
  requestSettingsNavigation: (view: ViewId | null, service?: string | null) => void;
  requestFocusService: (service: string) => void;
  clearSettingsNavigationRequest: () => void;
}

const initialIslandState = {
  desktopSupported: false,
  active: false,
  expanded: false,
  jenkinsEnabled: true,
  preferences: DEFAULT_ISLAND_PREFERENCES,
  loaded: false,
  settingsNavigationRequest: null as SettingsNavigationRequest | null,
};

export const useIslandStore = create<IslandStoreState>()((set) => ({
  ...initialIslandState,

  applySnapshot: (raw) => {
    const snapshot: IslandStateSnapshot = normalizeIslandState(raw);
    set({
      desktopSupported: snapshot.desktop_supported,
      active: snapshot.active,
      expanded: snapshot.expanded,
      jenkinsEnabled: snapshot.jenkins_enabled,
      preferences: snapshot.preferences,
      loaded: true,
    });
  },

  setActiveLocal: (active) => set((state) => ({
    active,
    expanded: active ? state.expanded : false,
  })),

  setExpandedLocal: (expanded) => set({ expanded }),

  setJenkinsEnabledLocal: (jenkinsEnabled) => set({ jenkinsEnabled }),

  setPreferencesLocal: (preferences) => set({ preferences }),

  requestSettingsNavigation: (view, service = null) => set((state) => ({
    settingsNavigationRequest: {
      view,
      service,
      nonce: (state.settingsNavigationRequest?.nonce ?? 0) + 1,
    },
  })),

  requestFocusService: (name) => set((state) => ({
    settingsNavigationRequest: {
      view: "services",
      service: name,
      nonce: (state.settingsNavigationRequest?.nonce ?? 0) + 1,
    },
  })),

  clearSettingsNavigationRequest: () => set({ settingsNavigationRequest: null }),
}));

export function resetIslandStore(): void {
  useIslandStore.setState({
    ...initialIslandState,
    preferences: { ...DEFAULT_ISLAND_PREFERENCES },
  });
}
