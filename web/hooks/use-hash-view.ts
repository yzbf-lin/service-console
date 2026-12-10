"use client";

import { useCallback, useEffect } from "react";

import type { ViewId } from "@/lib/types";
import { useConsoleUiStore } from "@/stores/console-ui-store";

const views = new Set<ViewId>(["general", "services", "jenkins", "logs"]);

function viewFromLocation(): ViewId {
  if (typeof window === "undefined") return "general";
  const raw = window.location.hash.slice(1);
  if (raw === "settings") return "general";
  const candidate = raw as ViewId;
  return views.has(candidate) ? candidate : "general";
}

/**
 * Hash-backed routing for the Settings window. Default landing section is
 * `general`; `#services`, `#jenkins`, and `#logs` deep-link directly to their
 * respective panels.
 */
export function useHashView() {
  const activeView = useConsoleUiStore((state) => state.activeView);
  const storeSetActiveView = useConsoleUiStore((state) => state.setActiveView);

  useEffect(() => {
    const syncFromHash = () => storeSetActiveView(viewFromLocation());
    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, [storeSetActiveView]);

  const setActiveView = useCallback((view: ViewId) => {
    storeSetActiveView(view);
    const url = new URL(window.location.href);
    url.hash = view === "general" ? "" : view;
    window.history.replaceState(null, "", url);
  }, [storeSetActiveView]);

  return { activeView, setActiveView };
}
