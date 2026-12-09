"use client";

import { MotionConfig } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { QuitConfirmDialog } from "@/components/quit-confirm-dialog";
import { createApiClient } from "@/lib/api-client";
import { CHROME_COLORS } from "@/lib/theme-colors";

function parseInitialParams() {
  if (typeof window === "undefined") {
    return { token: "", runningCount: 0 };
  }
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";
  const parsedRunning = Number.parseInt(params.get("running") || "0", 10);
  return {
    token,
    runningCount: Number.isFinite(parsedRunning) && parsedRunning > 0 ? parsedRunning : 0,
  };
}

export default function QuitConfirmPage() {
  const [initial] = useState(parseInitialParams);
  const [runningCount, setRunningCount] = useState(initial.runningCount);
  const [runningServiceNames, setRunningServiceNames] = useState<string[]>([]);

  const api = useMemo(() => createApiClient({ token: initial.token }), [initial.token]);

  useEffect(() => {
    document.documentElement.dataset.surface = "dialog";
    const preference = document.documentElement.dataset.themePreference || "system";
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncTheme = () => {
      const resolved = preference === "dark" || (preference === "system" && media.matches)
        ? "dark"
        : "light";
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
      document.querySelector("#themeColorMeta")?.setAttribute("content", CHROME_COLORS[resolved]);
    };
    syncTheme();
    media.addEventListener("change", syncTheme);
    return () => {
      media.removeEventListener("change", syncTheme);
      delete document.documentElement.dataset.surface;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void api.listServices()
      .then((services) => {
        if (cancelled) return;
        const active = services
          .filter((service) => (
            service.status === "RUNNING"
            || service.status === "STARTING"
            || service.status === "STOPPING"
          ))
          .map((service) => service.name);
        setRunningServiceNames(active);
        setRunningCount(active.length);
      })
      .catch(() => {
        // Keep the server-provided running count fallback if the request fails.
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const handleConfirm = useCallback(async () => {
    const result = await api.quitApp();
    return result.quitting;
  }, [api]);

  const handleCancel = useCallback(async () => {
    try {
      await api.cancelQuitApp();
    } catch {
      window.close();
    }
  }, [api]);

  return (
    <MotionConfig reducedMotion="user">
      <QuitConfirmDialog
        runningCount={runningCount}
        runningServiceNames={runningServiceNames}
        onConfirm={handleConfirm}
        onCancel={handleCancel}
      />
    </MotionConfig>
  );
}
