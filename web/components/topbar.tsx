"use client";

import Image from "next/image";
import { Moon, RefreshCw, Sun } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { ConnectionState, ViewId } from "@/lib/types";
import productLogo from "@/public/service-console-logo.png";

interface TopbarProps {
  activeView: ViewId;
  apiStatus: ConnectionState;
  socketStatus: ConnectionState;
  resolvedTheme: "light" | "dark";
  refreshing: boolean;
  runningCount: number;
  serviceCount: number;
  selectedServiceName: string | null;
  islandActive?: boolean;
  islandDesktopSupported?: boolean;
  onRefresh: () => void;
  onToggleTheme: () => void;
  onToggleIsland?: () => void;
}

const connectionCopy: Record<ConnectionState, { api: string; socket: string }> = {
  pending: { api: "API 检查中", socket: "实时连接中" },
  ok: { api: "API 正常", socket: "实时已连接" },
  error: { api: "API 不可用", socket: "实时已断开" },
};

const viewCopy: Record<ViewId, { title: string; description: string }> = {
  general: { title: "常规与灵动岛", description: "外观、灵动岛偏好、更新与 MCP 集成" },
  services: { title: "服务与日志", description: "服务定义、分组整理与按需实时日志" },
  jenkins: { title: "Jenkins 附属能力", description: "附属模块开关、实例管理与独立工作台" },
  logs: { title: "应用日志", description: "关键操作、警告与异常诊断" },
};

function ConnectionItem({ kind, state }: { kind: "api" | "socket"; state: ConnectionState }) {
  const label = kind === "api" ? "API" : "实时";
  const reducedMotion = useReducedMotion();
  const pulse = state === "pending" && !reducedMotion;
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[10px] text-muted-foreground"
      data-state={state}
      title={connectionCopy[state][kind]}
    >
      <motion.span
        className={cn(
          "size-1.5 rounded-full bg-warning",
          state === "ok" && "bg-success",
          state === "error" && "bg-destructive",
        )}
        animate={{ scale: pulse ? [1, 1.35, 1] : 1, opacity: pulse ? [0.65, 1, 0.65] : 1 }}
        transition={pulse ? { duration: 1.5, repeat: Infinity, ease: "easeInOut" } : { duration: 0 }}
        aria-hidden="true"
      />
      {label}
      <span className="sr-only">：{connectionCopy[state][kind]}</span>
    </span>
  );
}

function IslandModeIcon({ active }: { active: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className="size-4"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="2.25"
        y="6.25"
        width="15.5"
        height="7.5"
        rx="3.75"
        stroke="currentColor"
        strokeWidth="1.5"
        fill={active ? "currentColor" : "none"}
        fillOpacity={active ? 0.16 : 0}
      />
      <circle cx="6.75" cy="10" r="1.5" fill="currentColor" />
      <rect x="10.25" y="9.15" width="4.5" height="1.7" rx="0.85" fill="currentColor" opacity="0.72" />
    </svg>
  );
}

export function Topbar({
  activeView,
  apiStatus,
  socketStatus,
  resolvedTheme,
  refreshing,
  runningCount,
  serviceCount,
  selectedServiceName,
  islandActive = false,
  islandDesktopSupported = false,
  onRefresh,
  onToggleTheme,
  onToggleIsland,
}: TopbarProps) {
  const reducedMotion = useReducedMotion();
  const context = viewCopy[activeView];
  const detail = activeView === "services"
    ? selectedServiceName ?? `${runningCount}/${serviceCount} 运行中`
    : context.description;
  const showIslandButton = Boolean(onToggleIsland) && (!islandDesktopSupported || !islandActive);
  const islandButtonLabel = islandDesktopSupported
    ? "显示灵动岛"
    : islandActive
      ? "隐藏灵动岛预览"
      : "显示灵动岛预览";

  return (
    <header className="service-topbar z-40 grid h-12 min-h-12 items-center border-b bg-card">
      <div className="service-brand flex h-full min-w-0 items-center gap-2 border-r px-3" aria-label="Service Console 设置">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-black/10 bg-[#f7f8fa] shadow-sm">
          <Image className="size-5 object-contain" src={productLogo} alt="" aria-hidden="true" />
        </span>
        <div className="service-brand-copy min-w-0">
          <h1 className="truncate text-[13px] font-semibold tracking-tight">Service Console</h1>
          <p className="truncate text-[9px] text-muted-foreground max-[767px]:hidden">设置中心</p>
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-2 px-3 max-[767px]:hidden">
        <motion.div
          key={activeView}
          className="flex min-w-0 flex-1 items-center gap-2"
          initial={reducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
        >
          <h2 className="shrink-0 text-[12px] font-semibold">{context.title}</h2>
          <span className="text-border" aria-hidden="true">/</span>
          <span className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground">{detail}</span>
        </motion.div>
        <div className="flex shrink-0 items-center gap-3 border-l pl-3" aria-label="连接状态" aria-live="polite">
          <ConnectionItem kind="api" state={apiStatus} />
          <ConnectionItem kind="socket" state={socketStatus} />
        </div>
      </div>

      <div className="flex items-center justify-end gap-1 px-2.5">
        {showIslandButton ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn(
              "size-8 rounded-lg shadow-none",
              islandActive && "bg-accent text-accent-foreground",
            )}
            type="button"
            aria-pressed={islandActive}
            aria-label={islandButtonLabel}
            title={islandButtonLabel}
            onClick={onToggleIsland}
          >
            <IslandModeIcon active={islandActive} />
          </Button>
        ) : null}

        <Button
          variant="ghost"
          size="icon-sm"
          className="size-8 rounded-lg shadow-none"
          type="button"
          aria-label={resolvedTheme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
          title={resolvedTheme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
          onClick={onToggleTheme}
        >
          <AnimatePresence initial={false} mode="wait">
            <motion.span
              key={resolvedTheme}
              className="grid place-items-center"
              initial={reducedMotion ? false : { opacity: 0, rotate: -50, scale: 0.65 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: 35, scale: 0.72 }}
              transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              {resolvedTheme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </motion.span>
          </AnimatePresence>
        </Button>

        {activeView !== "general" ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-8 rounded-lg shadow-none"
            type="button"
            disabled={refreshing}
            aria-label={activeView === "jenkins" ? "刷新 Jenkins 实例" : activeView === "logs" ? "刷新应用日志" : "刷新服务列表"}
            title={activeView === "jenkins" ? "刷新 Jenkins 实例" : activeView === "logs" ? "刷新应用日志" : "刷新服务列表"}
            onClick={onRefresh}
          >
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
          </Button>
        ) : null}
      </div>
    </header>
  );
}
