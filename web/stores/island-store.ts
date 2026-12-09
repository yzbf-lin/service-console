"use client";

import { create } from "zustand";

import { normalizeIslandState } from "@/lib/api-client";
import { DEFAULT_ISLAND_PREFERENCES } from "@/lib/island-logic";
import type { IslandPreferences, IslandStateSnapshot } from "@/lib/types";

interface IslandStoreState {
  desktopSupported: boolean;
  active: boolean;
  expanded: boolean;
  preferences: IslandPreferences;
  loaded: boolean;
  focusedServiceRequest: { name: string; nonce: number } | null;

  applySnapshot: (snapshot: unknown) => void;
  setActiveLocal: (active: boolean) => void;
  setExpandedLocal: (expanded: boolean) => void;
  setPreferencesLocal: (preferences: IslandPreferences) => void;
  requestFocusService: (service: string) => void;
  clearFocusServiceRequest: () => void;
}

const initialIslandState = {
  desktopSupported: false,
  active: false,
  expanded: false,
  preferences: DEFAULT_ISLAND_PREFERENCES,
  loaded: false,
  focusedServiceRequest: null as { name: string; nonce: number } | null,
};

export const useIslandStore = create<IslandStoreState>()((set) => ({
  ...initialIslandState,

  applySnapshot: (raw) => {
    const snapshot: IslandStateSnapshot = normalizeIslandState(raw);
    set({
      desktopSupported: snapshot.desktop_supported,
      active: snapshot.active,
      expanded: snapshot.expanded,
      preferences: snapshot.preferences,
      loaded: true,
    });
  },

  setActiveLocal: (active) => set((state) => ({
    active,
    expanded: active ? state.expanded : false,
  })),

  setExpandedLocal: (expanded) => set({ expanded }),

  setPreferencesLocal: (preferences) => set({ preferences }),

  requestFocusService: (name) => set((state) => ({
    focusedServiceRequest: {
      name,
      nonce: (state.focusedServiceRequest?.nonce ?? 0) + 1,
    },
  })),

  clearFocusServiceRequest: () => set({ focusedServiceRequest: null }),
}));

export function resetIslandStore(): void {
  useIslandStore.setState({
    ...initialIslandState,
    preferences: { ...DEFAULT_ISLAND_PREFERENCES },
  });
}
