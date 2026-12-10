"use client";

import { FileWarning, ServerCog, SlidersHorizontal, Workflow } from "lucide-react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { useId } from "react";

import { cn } from "@/lib/cn";
import type { ViewId } from "@/lib/types";

interface SidebarNavProps {
  activeView: ViewId;
  updateAvailable?: boolean;
  jenkinsEnabled?: boolean;
  onViewChange: (view: ViewId) => void;
}

interface NavigationItem {
  id: ViewId;
  label: string;
  shortLabel: string;
  description: string;
  icon: typeof ServerCog;
}

const primaryItems: NavigationItem[] = [
  { id: "general", label: "常规与灵动岛", shortLabel: "常规", description: "外观、灵动岛与更新", icon: SlidersHorizontal },
  { id: "services", label: "服务与日志", shortLabel: "服务", description: "增删服务、分组与日志", icon: ServerCog },
];

const auxiliaryItems: NavigationItem[] = [
  { id: "jenkins", label: "Jenkins", shortLabel: "Jenkins", description: "独立附属能力", icon: Workflow },
];

const diagnosticItems: NavigationItem[] = [
  { id: "logs", label: "应用日志", shortLabel: "日志", description: "运行与异常诊断", icon: FileWarning },
];

function NavigationButton({
  activeView,
  id,
  label,
  shortLabel,
  description,
  icon: Icon,
  showUpdateIndicator = false,
  statusDot,
  onViewChange,
}: {
  activeView: ViewId;
  showUpdateIndicator?: boolean;
  statusDot?: "enabled" | "disabled";
  onViewChange: (view: ViewId) => void;
} & NavigationItem) {
  const active = activeView === id;
  const accessibleLabel = `${label}${showUpdateIndicator ? "，有可用更新" : ""}${
    statusDot === "enabled" ? "，已启用" : statusDot === "disabled" ? "，已关闭" : ""
  }`;
  const reducedMotion = useReducedMotion();

  return (
    <motion.button
      className={cn(
        "group relative flex w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-muted-foreground outline-none transition-colors",
        "hover:bg-accent/50 hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/80",
        "max-[767px]:h-full max-[767px]:w-auto max-[767px]:min-h-11 max-[767px]:min-w-0 max-[767px]:flex-1 max-[767px]:basis-0 max-[767px]:flex-col max-[767px]:justify-center max-[767px]:gap-1 max-[767px]:px-1 max-[767px]:py-1 max-[767px]:text-center max-[767px]:text-[10px]",
        active && "text-primary hover:bg-transparent hover:text-primary",
      )}
      type="button"
      data-view={id}
      aria-controls={`${id}View`}
      aria-current={active ? "page" : undefined}
      aria-label={accessibleLabel}
      whileTap={reducedMotion ? undefined : { scale: 0.98 }}
      transition={{ type: "spring", stiffness: 520, damping: 34 }}
      onClick={() => onViewChange(id)}
    >
      {active ? (
        <motion.span
          className="navigation-selection absolute inset-0 rounded-md"
          layoutId="active-navigation-surface"
          transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 32 }}
          aria-hidden="true"
        />
      ) : null}
      <Icon className="relative z-[1] size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
      <span className="relative z-[1] min-w-0 flex-1 max-[767px]:hidden">
        <span className="flex items-center gap-1.5">
          <strong className="truncate text-[12px] font-medium">{label}</strong>
          {showUpdateIndicator ? (
            <span
              className="size-1.5 shrink-0 rounded-full bg-destructive"
              data-update-indicator
              aria-hidden="true"
            />
          ) : null}
          {statusDot ? (
            <span
              className={cn(
                "ml-auto size-1.5 shrink-0 rounded-full",
                statusDot === "enabled" ? "bg-success" : "bg-muted-foreground/40",
              )}
              data-auxiliary-status={statusDot}
              aria-hidden="true"
            />
          ) : null}
        </span>
        <small className="mt-0.5 block truncate text-[10px] font-normal text-muted-foreground">
          {description}
        </small>
      </span>
      <span className="relative z-[1] hidden leading-none max-[767px]:block">{shortLabel}</span>
      {showUpdateIndicator ? (
        <span
          className="absolute top-1.5 right-1.5 hidden size-1.5 rounded-full bg-destructive ring-2 ring-card max-[767px]:block"
          aria-hidden="true"
        />
      ) : null}
    </motion.button>
  );
}

export function SidebarNav({
  activeView,
  updateAvailable = false,
  jenkinsEnabled = true,
  onViewChange,
}: SidebarNavProps) {
  const navigationId = useId();
  return (
    <LayoutGroup id={navigationId}>
      <aside
        className={cn(
          "flex min-h-0 w-[var(--workspace-sidebar-width)] shrink-0 flex-col border-r bg-sidebar",
          "max-[767px]:fixed max-[767px]:inset-x-1.5 max-[767px]:bottom-[max(6px,env(safe-area-inset-bottom))] max-[767px]:z-50",
          "max-[767px]:h-[54px] max-[767px]:w-auto max-[767px]:flex-row max-[767px]:rounded-lg max-[767px]:border max-[767px]:bg-card/95 max-[767px]:p-1 max-[767px]:shadow-lg max-[767px]:backdrop-blur-xl",
        )}
        aria-label="设置导航"
        data-rail="settings-nav"
      >
        <nav className="flex min-h-0 flex-1 flex-col overflow-y-auto max-[767px]:flex-row max-[767px]:overflow-visible" aria-label="设置分区">
          <div
            className="flex shrink-0 flex-col gap-1 p-2 max-[767px]:min-w-0 max-[767px]:flex-[2] max-[767px]:flex-row max-[767px]:gap-0 max-[767px]:p-0"
            data-nav-section="primary"
          >
            <p className="px-2 pt-1 pb-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground max-[767px]:hidden">
              核心设置
            </p>
            {primaryItems.map((item) => (
              <NavigationButton
                key={item.id}
                {...item}
                activeView={activeView}
                showUpdateIndicator={item.id === "general" && updateAvailable}
                onViewChange={onViewChange}
              />
            ))}
          </div>

          <div
            className="flex shrink-0 flex-col gap-1 border-t p-2 max-[767px]:min-w-0 max-[767px]:flex-1 max-[767px]:flex-row max-[767px]:gap-0 max-[767px]:border-t-0 max-[767px]:p-0"
            data-nav-section="auxiliary"
          >
            <p className="px-2 pt-1 pb-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground max-[767px]:hidden">
              附属能力
            </p>
            {auxiliaryItems.map((item) => (
              <NavigationButton
                key={item.id}
                {...item}
                activeView={activeView}
                statusDot={jenkinsEnabled ? "enabled" : "disabled"}
                onViewChange={onViewChange}
              />
            ))}
          </div>

          <div
            className="mt-auto flex shrink-0 flex-col gap-1 border-t p-2 max-[767px]:mt-0 max-[767px]:min-w-0 max-[767px]:flex-1 max-[767px]:flex-row max-[767px]:gap-0 max-[767px]:border-t-0 max-[767px]:p-0"
            data-nav-section="secondary"
          >
            <p className="px-2 pt-1 pb-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground max-[767px]:hidden">
              诊断
            </p>
            {diagnosticItems.map((item) => (
              <NavigationButton
                key={item.id}
                {...item}
                activeView={activeView}
                onViewChange={onViewChange}
              />
            ))}
          </div>
        </nav>
      </aside>
    </LayoutGroup>
  );
}
