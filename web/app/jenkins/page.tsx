"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { Moon, RefreshCw, Settings, Sun } from "lucide-react";
import { MotionConfig } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { JenkinsView } from "@/components/jenkins-view";
import { ToastProvider } from "@/components/toast-provider";
import { useIsland } from "@/hooks/use-island";
import { useTheme } from "@/hooks/use-theme";
import { createApiClient } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import productLogo from "@/public/service-console-logo.png";
import { useNotify } from "@/stores/toast-store";

function JenkinsWorkbenchContent() {
  const router = useRouter();
  const notify = useNotify();
  const [token] = useState(() => (
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("token") || ""
  ));
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const api = useMemo(() => createApiClient({ token }), [token]);

  const showError = useCallback((title: string, message: string) => {
    notify(title, message, "error");
    void api.reportClientError("ui.error", `${title}：${message}`);
  }, [api, notify]);

  const showSuccess = useCallback((title: string, message: string) => {
    notify(title, message, "success");
  }, [notify]);

  const { resolvedTheme, toggleTheme } = useTheme(
    token,
    useCallback((message: string) => showError("主题偏好未保存", message), [showError]),
  );

  const island = useIsland({ api, enabled: true, onError: showError });

  // Subscribe to WebSocket theme & island state broadcasts so disabling Jenkins or toggling theme stays live.
  useEffect(() => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = new URL(`${protocol}//${window.location.host}/ws/events`);
    if (token) url.searchParams.set("token", token);
    url.searchParams.set("events", "status");

    let disposed = false;
    let socket: WebSocket | null = null;
    try {
      socket = new WebSocket(url.toString());
      socket.addEventListener("message", (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse(String(event.data)) as { type?: string; theme?: string };
          if (payload.type === "theme" && typeof payload.theme === "string") {
            window.dispatchEvent(new CustomEvent("service-console:theme", { detail: payload.theme }));
          }
        } catch {
          // Ignore malformed payloads.
        }
      });
    } catch {
      // Offline or test environment.
    }
    return () => {
      disposed = true;
      socket?.close();
    };
  }, [token]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    setRefreshSignal((value) => value + 1);
    window.setTimeout(() => setRefreshing(false), 450);
  }, []);

  const handleOpenSettings = useCallback(() => {
    if (island.desktopSupported) {
      void island.openSettings({ view: "jenkins" });
      return;
    }
    const query = token ? `?token=${encodeURIComponent(token)}` : "";
    router.push(`/${query}#jenkins`);
  }, [island, router, token]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="service-console-shell" data-surface="jenkins-workbench">
        <header className="z-40 flex h-12 min-h-12 shrink-0 items-center justify-between gap-3 border-b bg-card px-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-black/10 bg-[#f7f8fa] shadow-sm">
              <Image className="size-5 object-contain" src={productLogo} alt="" aria-hidden="true" />
            </span>
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-[13px] font-semibold tracking-tight">Jenkins 工作台</h1>
              <Badge variant="secondary" className="rounded-md px-1.5 py-0.5 text-[9px]">附属能力</Badge>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 rounded-lg px-2.5 text-[11px] shadow-none"
              type="button"
              onClick={handleOpenSettings}
            >
              <Settings className="size-3.5" aria-hidden="true" />
              设置
            </Button>

            <Button
              variant="ghost"
              size="icon-sm"
              className="size-8 rounded-lg shadow-none"
              type="button"
              aria-label={resolvedTheme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
              title={resolvedTheme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
              onClick={toggleTheme}
            >
              {resolvedTheme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>

            <Button
              variant="ghost"
              size="icon-sm"
              className="size-8 rounded-lg shadow-none"
              type="button"
              disabled={refreshing}
              aria-label="刷新 Jenkins"
              title="刷新 Jenkins"
              onClick={handleRefresh}
            >
              <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
            </Button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {island.loaded && !island.jenkinsEnabled ? (
            <main className="flex flex-1 flex-col items-center justify-center gap-2.5 px-6 text-center">
              <h2 className="text-[14px] font-semibold">Jenkins 附属能力已关闭</h2>
              <p className="max-w-sm text-[11px] text-muted-foreground">
                可在设置页的「附属能力 → Jenkins」中重新启用该模块。
              </p>
              <Button size="sm" variant="outline" onClick={handleOpenSettings}>
                前往设置启用
              </Button>
            </main>
          ) : (
            <JenkinsView
              api={api}
              active
              refreshSignal={refreshSignal}
              theme={resolvedTheme}
              onError={showError}
              onSuccess={showSuccess}
            />
          )}
        </div>
      </div>
    </MotionConfig>
  );
}

export default function JenkinsWorkbenchPage() {
  return (
    <ToastProvider>
      <JenkinsWorkbenchContent />
    </ToastProvider>
  );
}
