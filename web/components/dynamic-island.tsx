"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  FolderInput,
  GripHorizontal,
  GripVertical,
  LoaderCircle,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Pin,
  PinOff,
  Play,
  Plus,
  Power,
  RotateCw,
  Settings,
  Square,
  Terminal,
  Workflow,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { IslandCommandPopover } from "@/components/island-command-popover";
import { cn } from "@/lib/cn";
import {
  ISLAND_COLLAPSE_GRACE_MS,
  type IslandHoverPhase,
  type IslandLiveEvent,
  type IslandScope,
  buildCompactDotsModel,
  buildIslandGroupSections,
  computeViewportDockPosition,
  diffServiceTransitions,
  groupAccentColor,
  isServiceActive,
  isServiceAttention,
  isVerticalEdge,
  islandEdgeLabel,
  nextHoverPhase,
  rankIslandRotationServices,
  snapViewportRectToEdge,
  statusDotColor,
} from "@/lib/island-logic";
import {
  currentUptime,
  formatBytes,
  formatDuration,
  formatPercent,
  getServiceActionDisabled,
  statusLabel,
} from "@/lib/service-logic";
import type {
  ConnectionState,
  IslandEdge,
  IslandPreferences,
  IslandPreferencesPatch,
  NormalizedService,
  ServiceGroupAction,
  ServiceLifecycleAction,
  ServiceStatus,
  ServiceUpdateInput,
  ViewId,
} from "@/lib/types";

export interface DynamicIslandProps {
  surface: "window" | "overlay";
  desktopSupported: boolean;
  active?: boolean;
  jenkinsEnabled?: boolean;
  services: NormalizedService[];
  groups: string[];
  busyServices: Set<string>;
  busyGroups: Set<string>;
  socketStatus: ConnectionState;
  preferences: IslandPreferences;
  onServiceAction: (name: string, action: ServiceLifecycleAction) => void | Promise<void>;
  onGroupAction: (
    group: string,
    action: ServiceGroupAction,
    options?: { activeOnly?: boolean },
  ) => void | Promise<void>;
  onMoveService?: (service: string, group: string | null, position?: number) => void | Promise<unknown>;
  onCreateGroup?: (name: string) => void | Promise<unknown>;
  onUpdateService?: (name: string, input: ServiceUpdateInput) => void | Promise<unknown>;
  onUpdatePreferences: (patch: IslandPreferencesPatch) => void | Promise<unknown>;
  onLayoutChange?: (
    expanded: boolean,
    width: number,
    height: number,
    interactive?: boolean,
  ) => void | Promise<unknown>;
  onStartNativeDrag?: () => void;
  onOpenSettings?: (options?: { view?: ViewId | null; service?: string | null }) => void;
  onOpenJenkins?: () => void;
  onExitIsland?: () => void;
  onQuitApp?: () => void | Promise<unknown>;
}

const EDGE_CYCLE: readonly IslandEdge[] = ["top", "right", "bottom", "left"];
const DRAG_THRESHOLD_PX = 6;
const ROTATION_INTERVAL_MS = 4_000;
const TICKER_DURATION_MS = 4_200;
const ALERT_PEEK_DURATION_MS = 6_500;
const EXPANDED_PANEL_WIDTH = 448;
const COMMAND_POPOVER_MIN_HEIGHT = 352;
const COLLAPSED_HORIZONTAL_WIDTH = 286;
const COLLAPSED_HORIZONTAL_HEIGHT = 36;
const COLLAPSED_VERTICAL_WIDTH = 44;
const COLLAPSED_VERTICAL_HEIGHT = 152;
const ALERT_PEEK_WIDTH = 368;
const ALERT_PEEK_HEIGHT = 78;

const NATIVE_EXPANDED_WIDTH = 488;
const NATIVE_EXPANDED_HEIGHT = 564;
const NATIVE_ALERT_WIDTH = 404;
const NATIVE_ALERT_HEIGHT = 104;
const NATIVE_COLLAPSED_H_WIDTH = 324;
const NATIVE_COLLAPSED_H_HEIGHT = 52;
const NATIVE_COLLAPSED_V_WIDTH = 58;
const NATIVE_COLLAPSED_V_HEIGHT = 176;

function nextEdgeInCycle(current: IslandEdge): IslandEdge {
  const index = EDGE_CYCLE.indexOf(current);
  return EDGE_CYCLE[(index + 1) % EDGE_CYCLE.length];
}

function EdgeIcon({ edge, className }: { edge: IslandEdge; className?: string }) {
  switch (edge) {
    case "left":
      return <PanelLeft className={className} aria-hidden="true" />;
    case "right":
      return <PanelRight className={className} aria-hidden="true" />;
    case "bottom":
      return <PanelBottom className={className} aria-hidden="true" />;
    default:
      return <PanelTop className={className} aria-hidden="true" />;
  }
}

function StatusBeacon({
  status,
  size = "md",
}: {
  status: ServiceStatus;
  size?: "sm" | "md";
}) {
  const color = statusDotColor(status);
  const pulse = status === "STARTING" || status === "STOPPING" || status === "FAILED";
  const glow = status === "RUNNING" || status === "FAILED";
  const dimension = size === "sm" ? "size-2" : "size-2.5";

  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center", dimension)} aria-hidden="true">
      {pulse ? (
        <span
          className="island-led-ring absolute inset-0 rounded-full"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span
        className={cn("relative rounded-full", dimension)}
        style={{
          backgroundColor: status === "STOPPED" || status === "UNKNOWN" ? "transparent" : color,
          border: status === "STOPPED" || status === "UNKNOWN" ? `1.5px solid ${color}` : undefined,
          boxShadow: glow ? `0 0 8px ${color}` : undefined,
        }}
      />
    </span>
  );
}

/**
 * Concave optical shoulder fillets inspired by CodeIsland's NotchPanelShape,
 * visually pouring the Dynamic Island out of the docked screen bezel.
 */
function EdgeShoulders({ edge, expanded }: { edge: IslandEdge; expanded: boolean }) {
  const shoulder = expanded ? 12 : 8;
  const fill = "var(--island-obsidian)";

  if (edge === "top") {
    return (
      <>
        <svg
          width={shoulder}
          height={shoulder}
          viewBox="0 0 12 12"
          className="pointer-events-none absolute top-0 -left-[1px] -translate-x-full"
          aria-hidden="true"
        >
          <path d="M12 0 L0 0 C6.6 0 12 5.4 12 12 Z" fill={fill} />
        </svg>
        <svg
          width={shoulder}
          height={shoulder}
          viewBox="0 0 12 12"
          className="pointer-events-none absolute top-0 -right-[1px] translate-x-full"
          aria-hidden="true"
        >
          <path d="M0 0 L12 0 C5.4 0 0 5.4 0 12 Z" fill={fill} />
        </svg>
      </>
    );
  }

  if (edge === "bottom") {
    return (
      <>
        <svg
          width={shoulder}
          height={shoulder}
          viewBox="0 0 12 12"
          className="pointer-events-none absolute bottom-0 -left-[1px] -translate-x-full"
          aria-hidden="true"
        >
          <path d="M12 12 L0 12 C6.6 12 12 6.6 12 0 Z" fill={fill} />
        </svg>
        <svg
          width={shoulder}
          height={shoulder}
          viewBox="0 0 12 12"
          className="pointer-events-none absolute bottom-0 -right-[1px] translate-x-full"
          aria-hidden="true"
        >
          <path d="M0 12 L12 12 C5.4 12 0 6.6 0 0 Z" fill={fill} />
        </svg>
      </>
    );
  }

  if (edge === "left") {
    return (
      <>
        <svg
          width={shoulder}
          height={shoulder}
          viewBox="0 0 12 12"
          className="pointer-events-none absolute -top-[1px] left-0 -translate-y-full"
          aria-hidden="true"
        >
          <path d="M0 12 L0 0 C0 6.6 5.4 12 12 12 Z" fill={fill} />
        </svg>
        <svg
          width={shoulder}
          height={shoulder}
          viewBox="0 0 12 12"
          className="pointer-events-none absolute -bottom-[1px] left-0 translate-y-full"
          aria-hidden="true"
        >
          <path d="M0 0 L0 12 C0 5.4 5.4 0 12 0 Z" fill={fill} />
        </svg>
      </>
    );
  }

  return (
    <>
      <svg
        width={shoulder}
        height={shoulder}
        viewBox="0 0 12 12"
        className="pointer-events-none absolute -top-[1px] right-0 -translate-y-full"
        aria-hidden="true"
      >
        <path d="M12 12 L12 0 C12 6.6 6.6 12 0 12 Z" fill={fill} />
      </svg>
      <svg
        width={shoulder}
        height={shoulder}
        viewBox="0 0 12 12"
        className="pointer-events-none absolute -bottom-[1px] right-0 translate-y-full"
        aria-hidden="true"
      >
        <path d="M12 0 L12 12 C12 5.4 6.6 0 0 0 Z" fill={fill} />
      </svg>
    </>
  );
}

/**
 * Pure GPU-composited label swap (opacity + translateY only, zero blur repaints).
 */
function MorphLabel({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  const reducedMotion = useReducedMotion();
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={value}
        className={cn("inline-block truncate", className)}
        initial={reducedMotion ? false : { opacity: 0, y: 3 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -3 }}
        transition={{ duration: reducedMotion ? 0 : 0.14, ease: [0.22, 1, 0.36, 1] }}
      >
        {value}
      </motion.span>
    </AnimatePresence>
  );
}

interface IslandServiceRowProps {
  service: NormalizedService;
  busy: boolean;
  uptimeText: string | null;
  allGroups: readonly string[];
  editingGroup: boolean;
  editingCommand: boolean;
  groupPosition: number;
  groupTotal: number;
  onServiceAction: (name: string, action: ServiceLifecycleAction) => void | Promise<void>;
  onOpenCommandEditor: (service: string) => void;
  onToggleGroupEditor?: (service: string) => void;
  onAssignGroup?: (service: string, group: string | null, position?: number) => void | Promise<unknown>;
  onCreateAndAssignGroup?: (service: string, groupName: string) => Promise<string | null>;
}

const IslandServiceRow = memo(function IslandServiceRow({
  service,
  busy,
  uptimeText,
  allGroups,
  editingGroup,
  editingCommand,
  groupPosition,
  groupTotal,
  onServiceAction,
  onOpenCommandEditor,
  onToggleGroupEditor,
  onAssignGroup,
  onCreateAndAssignGroup,
}: IslandServiceRowProps) {
  const [newGroupName, setNewGroupName] = useState("");
  const [groupFormError, setGroupFormError] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);

  const disabled = getServiceActionDisabled(service.status, busy);
  const active = isServiceActive(service);
  const memory = service.memoryBytes !== null
    ? formatBytes(service.memoryBytes)
    : formatPercent(service.memoryPercent);

  const handleCreateGroupSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!onCreateAndAssignGroup || creatingGroup) return;
    const trimmed = newGroupName.trim();
    if (!trimmed) {
      setGroupFormError("请输入分组名");
      return;
    }
    if (trimmed === "未分组") {
      setGroupFormError("不能使用“未分组”");
      return;
    }
    setCreatingGroup(true);
    setGroupFormError("");
    try {
      const error = await onCreateAndAssignGroup(service.name, trimmed);
      if (error) {
        setGroupFormError(error);
      } else {
        setNewGroupName("");
      }
    } finally {
      setCreatingGroup(false);
    }
  };

  return (
    <div
      data-island-service={service.name}
      data-island-status={service.status}
      className="group/row transition-colors hover:bg-[var(--island-surface-hover)]"
    >
      <div className="flex items-center justify-between gap-2.5 px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <StatusBeacon status={service.status} size="sm" />
            <span className="min-w-0 truncate text-[12px] font-medium text-[var(--island-ink)]">
              {service.name}
            </span>
            {service.status !== "RUNNING" || busy ? (
              <span
                className={cn(
                  "shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-medium",
                  service.status === "FAILED"
                    ? "bg-[var(--island-crimson)]/20 text-[#ff8982]"
                    : service.status === "STARTING" || service.status === "STOPPING" || busy
                      ? "bg-[var(--island-amber)]/20 text-[#ffc457]"
                      : "bg-white/[0.07] text-white/55",
                )}
              >
                {busy ? "处理中" : statusLabel(service.status)}
              </span>
            ) : null}
          </div>

          <p className="mt-0.5 flex items-center gap-2 truncate pl-4 font-mono text-[10px] tabular-nums text-[var(--island-ink-muted)]">
            {service.status === "FAILED" ? (
              <span className="truncate text-[#ff8982]/90">
                {service.lastError || (service.exitCode !== null ? `退出码 ${service.exitCode}` : "运行异常")}
              </span>
            ) : active ? (
              <>
                <span>PID {service.pid ?? "—"}</span>
                <span>CPU {formatPercent(service.cpuPercent)}</span>
                <span>{memory}</span>
                {uptimeText ? <span className="truncate">{uptimeText}</span> : null}
              </>
            ) : (
              <span className="truncate">{service.command || "已停止"}</span>
            )}
          </p>
        </div>

        {/* Quick service control actions */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-no-drag="true"
            data-island-action="edit-command"
            aria-haspopup="dialog"
            aria-expanded={editingCommand}
            aria-label={`编辑 ${service.name} 命令`}
            title={`查看/编辑 ${service.name} 命令`}
            onClick={() => onOpenCommandEditor(service.name)}
            className={cn(
              "grid h-6 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full transition-[width,margin,opacity,transform,background-color,color] duration-150 ease-out",
              editingCommand
                ? "pointer-events-auto mr-0 w-6 scale-100 bg-white/20 text-white opacity-100"
                : "pointer-events-none -mr-1 w-0 scale-90 text-white/50 opacity-0 group-hover/row:pointer-events-auto group-hover/row:mr-0 group-hover/row:w-6 group-hover/row:scale-100 group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:mr-0 group-focus-within/row:w-6 group-focus-within/row:scale-100 group-focus-within/row:opacity-100 hover:bg-white/12 hover:text-white focus-visible:pointer-events-auto focus-visible:mr-0 focus-visible:w-6 focus-visible:scale-100 focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-white/40",
            )}
          >
            <Terminal className="size-3 shrink-0" aria-hidden="true" />
          </button>

          {onAssignGroup && onToggleGroupEditor ? (
            <button
              type="button"
              data-no-drag="true"
              data-island-action="edit-group"
              disabled={busy}
              aria-expanded={editingGroup}
              aria-label={`调整 ${service.name} 分组`}
              title={`调整 ${service.name} 分组`}
              onClick={() => {
                setGroupFormError("");
                onToggleGroupEditor(service.name);
              }}
              className={cn(
                "grid size-6 cursor-pointer place-items-center rounded-full transition-colors disabled:opacity-35",
                editingGroup
                  ? "bg-white/20 text-white"
                  : "text-white/45 hover:bg-white/10 hover:text-white",
              )}
            >
              <FolderInput className="size-3" />
            </button>
          ) : null}

          {active || service.status === "FAILED" ? (
            <button
              type="button"
              data-no-drag="true"
              data-island-action="restart"
              disabled={disabled.restart}
              aria-label={`重启 ${service.name}`}
              title={`快速重启 ${service.name}`}
              onClick={() => void onServiceAction(service.name, "restart")}
              className={cn(
                "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] font-medium transition-colors disabled:opacity-35",
                service.status === "FAILED"
                  ? "bg-[var(--island-crimson)]/20 text-[#ff8982] hover:bg-[var(--island-crimson)]/35"
                  : "bg-white/10 text-white/90 hover:bg-white/18",
              )}
            >
              <RotateCw className={cn("size-3", (busy || service.status === "STARTING" || service.status === "STOPPING") && "animate-spin")} />
              <span>重启</span>
            </button>
          ) : (
            <button
              type="button"
              data-no-drag="true"
              data-island-action="start"
              disabled={disabled.start}
              aria-label={`启动 ${service.name}`}
              title={`启动 ${service.name}`}
              onClick={() => void onServiceAction(service.name, "start")}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-[var(--island-emerald)]/18 px-2.5 text-[10px] font-medium text-[#6ee787] transition-colors hover:bg-[var(--island-emerald)]/30 disabled:opacity-35"
            >
              <Play className="size-3" />
              <span>启动</span>
            </button>
          )}

          {active ? (
            <button
              type="button"
              data-no-drag="true"
              data-island-action="stop"
              disabled={disabled.stop}
              aria-label={`停止 ${service.name}`}
              title={`停止 ${service.name}`}
              onClick={() => void onServiceAction(service.name, "stop")}
              className="grid size-6 cursor-pointer place-items-center rounded-full bg-white/[0.06] text-white/65 transition-colors hover:bg-[var(--island-crimson)]/25 hover:text-[#ff7b72] disabled:opacity-35"
            >
              <Square className="size-2.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Inline group adjustment drawer: stays strictly inside the Island hover bounds */}
      {editingGroup && onAssignGroup ? (
        <div
          data-no-drag="true"
          data-island-group-editor={service.name}
          className="border-t border-white/[0.06] bg-black/30 px-3 py-2"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[10px] font-medium text-white/65">调整分组</span>
            <div className="flex items-center gap-1">
              {groupTotal > 1 ? (
                <>
                  <button
                    type="button"
                    data-no-drag="true"
                    disabled={busy || groupPosition <= 0}
                    aria-label={`将 ${service.name} 在组内上移`}
                    title="组内上移"
                    onClick={() => void onAssignGroup(service.name, service.group, groupPosition - 1)}
                    className="grid size-5 cursor-pointer place-items-center rounded bg-white/[0.06] text-white/70 transition-colors hover:bg-white/14 hover:text-white disabled:opacity-30"
                  >
                    <ArrowUp className="size-2.5" />
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    disabled={busy || groupPosition >= groupTotal - 1}
                    aria-label={`将 ${service.name} 在组内下移`}
                    title="组内下移"
                    onClick={() => void onAssignGroup(service.name, service.group, groupPosition + 1)}
                    className="grid size-5 cursor-pointer place-items-center rounded bg-white/[0.06] text-white/70 transition-colors hover:bg-white/14 hover:text-white disabled:opacity-30"
                  >
                    <ArrowDown className="size-2.5" />
                  </button>
                </>
              ) : null}
              <button
                type="button"
                data-no-drag="true"
                aria-label="收起分组调整"
                onClick={() => onToggleGroupEditor?.(service.name)}
                className="grid size-5 cursor-pointer place-items-center rounded text-white/45 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="size-2.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={`为 ${service.name} 选择分组`}>
            <button
              type="button"
              data-no-drag="true"
              disabled={busy}
              aria-pressed={service.group === null}
              onClick={() => void onAssignGroup(service.name, null)}
              className={cn(
                "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] font-medium transition-colors disabled:opacity-40",
                service.group === null
                  ? "bg-white text-[#050507]"
                  : "bg-white/[0.07] text-white/75 hover:bg-white/15 hover:text-white",
              )}
            >
              {service.group === null ? <Check className="size-2.5" /> : null}
              <span>未分组</span>
            </button>
            {allGroups.map((group) => {
              const selected = service.group === group;
              return (
                <button
                  key={group}
                  type="button"
                  data-no-drag="true"
                  disabled={busy}
                  aria-pressed={selected}
                  onClick={() => void onAssignGroup(service.name, group)}
                  className={cn(
                    "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full px-2 text-[10px] font-medium transition-colors disabled:opacity-40",
                    selected
                      ? "bg-white text-[#050507]"
                      : "bg-white/[0.07] text-white/75 hover:bg-white/15 hover:text-white",
                  )}
                >
                  {selected ? (
                    <Check className="size-2.5" />
                  ) : (
                    <span
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: groupAccentColor(group) }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="max-w-[140px] truncate">{group}</span>
                </button>
              );
            })}
          </div>

          {onCreateAndAssignGroup ? (
            <form
              className="mt-2 flex items-center gap-1.5"
              onSubmit={(event) => void handleCreateGroupSubmit(event)}
            >
              <input
                type="text"
                data-no-drag="true"
                value={newGroupName}
                maxLength={80}
                disabled={busy || creatingGroup}
                aria-label="新建分组名称"
                placeholder="新建分组并移入…"
                onChange={(event) => {
                  setNewGroupName(event.target.value);
                  setGroupFormError("");
                }}
                className="h-6 min-w-0 flex-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 text-[10px] text-white placeholder:text-white/35 outline-none focus:border-white/30"
              />
              <button
                type="submit"
                data-no-drag="true"
                disabled={busy || creatingGroup || !newGroupName.trim()}
                className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-white/14 px-2.5 text-[10px] font-medium text-white transition-colors hover:bg-white/22 disabled:opacity-35"
              >
                {creatingGroup ? <LoaderCircle className="size-2.5 animate-spin" /> : <Plus className="size-2.5" />}
                <span>移入</span>
              </button>
            </form>
          ) : null}

          {groupFormError ? (
            <p className="mt-1 text-[9px] text-[#ff8982]" role="alert">{groupFormError}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}, (prev, next) => (
  prev.busy === next.busy
  && prev.uptimeText === next.uptimeText
  && prev.allGroups === next.allGroups
  && prev.editingGroup === next.editingGroup
  && prev.editingCommand === next.editingCommand
  && prev.groupPosition === next.groupPosition
  && prev.groupTotal === next.groupTotal
  && prev.onServiceAction === next.onServiceAction
  && prev.onOpenCommandEditor === next.onOpenCommandEditor
  && prev.onToggleGroupEditor === next.onToggleGroupEditor
  && prev.onAssignGroup === next.onAssignGroup
  && prev.onCreateAndAssignGroup === next.onCreateAndAssignGroup
  && prev.service.name === next.service.name
  && prev.service.group === next.service.group
  && prev.service.status === next.service.status
  && prev.service.pid === next.service.pid
  && prev.service.cpuPercent === next.service.cpuPercent
  && prev.service.memoryBytes === next.service.memoryBytes
  && prev.service.memoryPercent === next.service.memoryPercent
  && prev.service.command === next.service.command
  && prev.service.lastError === next.service.lastError
  && prev.service.exitCode === next.service.exitCode
));

function dockedInnerRadiusClass(edge: IslandEdge, expanded: boolean): string {
  switch (edge) {
    case "top":
      return expanded ? "rounded-t-none rounded-b-[23px]" : "rounded-t-none rounded-b-[17px]";
    case "bottom":
      return expanded ? "rounded-b-none rounded-t-[23px]" : "rounded-b-none rounded-t-[17px]";
    case "left":
      return expanded ? "rounded-l-none rounded-r-[23px]" : "rounded-l-none rounded-r-[19px]";
    case "right":
      return expanded ? "rounded-r-none rounded-l-[23px]" : "rounded-r-none rounded-l-[19px]";
  }
}

function dockedRadiusClass(edge: IslandEdge, expanded: boolean): string {
  switch (edge) {
    case "top":
      return expanded
        ? "rounded-t-none rounded-b-[24px] border border-t-0 border-white/10"
        : "rounded-t-none rounded-b-[18px] border border-t-0 border-white/10";
    case "bottom":
      return expanded
        ? "rounded-b-none rounded-t-[24px] border border-b-0 border-white/10"
        : "rounded-b-none rounded-t-[18px] border border-b-0 border-white/10";
    case "left":
      return expanded
        ? "rounded-l-none rounded-r-[24px] border border-l-0 border-white/10"
        : "rounded-l-none rounded-r-[20px] border border-l-0 border-white/10";
    case "right":
      return expanded
        ? "rounded-r-none rounded-l-[24px] border border-r-0 border-white/10"
        : "rounded-r-none rounded-l-[20px] border border-r-0 border-white/10";
  }
}

function transformOriginForEdge(edge: IslandEdge): string {
  switch (edge) {
    case "top":
      return "top center";
    case "bottom":
      return "bottom center";
    case "left":
      return "center left";
    case "right":
      return "center right";
  }
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest("button, a, input, select, textarea, [role='tab'], [data-no-drag='true']"));
}

export function DynamicIsland({
  surface,
  desktopSupported,
  active = true,
  jenkinsEnabled = true,
  services,
  groups,
  busyServices,
  busyGroups,
  socketStatus,
  preferences,
  onServiceAction,
  onGroupAction,
  onMoveService,
  onCreateGroup,
  onUpdateService,
  onUpdatePreferences,
  onLayoutChange,
  onStartNativeDrag,
  onOpenSettings,
  onOpenJenkins,
  onExitIsland,
  onQuitApp,
}: DynamicIslandProps) {
  const reducedMotion = useReducedMotion();
  const [hoverPhase, setHoverPhase] = useState<IslandHoverPhase>("collapsed");
  const [pinned, setPinned] = useState(false);
  const [confirmingQuit, setConfirmingQuit] = useState(false);
  const [quitting, setQuitting] = useState(false);
  const [editingGroupService, setEditingGroupService] = useState<string | null>(null);
  const [editingCommandService, setEditingCommandService] = useState<string | null>(null);
  const [scope, setScope] = useState<IslandScope>("active");
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [rotationIndex, setRotationIndex] = useState(0);
  const [liveTicker, setLiveTicker] = useState<IslandLiveEvent | null>(null);
  const [alertPeek, setAlertPeek] = useState<IslandLiveEvent | null>(null);
  const [unseenGlance, setUnseenGlance] = useState<"ready" | "failed" | null>(null);
  const [frozenOrder, setFrozenOrder] = useState<string[] | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Browser overlay drag & live measured box size (keeps bottom/right edges pixel-flush).
  const [viewport, setViewport] = useState(() => ({
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    height: typeof window === "undefined" ? 800 : window.innerHeight,
  }));
  const [measuredBox, setMeasuredBox] = useState<{ width: number; height: number } | null>(null);
  const [expandedNaturalHeight, setExpandedNaturalHeight] = useState<number | null>(null);
  const [scrollFade, setScrollFade] = useState<{ top: boolean; bottom: boolean }>({ top: false, bottom: false });
  const [dragState, setDragState] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
    previewEdge: IslandEdge;
  } | null>(null);

  const shellRef = useRef<HTMLDivElement>(null);
  const expandedChromeRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollContentRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const layoutTimerRef = useRef<number | null>(null);
  const layoutVerifyTimerRef = useRef<number | null>(null);
  const tickerTimerRef = useRef<number | null>(null);
  const alertTimerRef = useRef<number | null>(null);
  const lastLayoutKeyRef = useRef<string>("");
  const previousStatusesRef = useRef<Map<string, ServiceStatus> | null>(null);
  const hoveredRef = useRef(false);
  const expandedRef = useRef(false);
  const dragOriginRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    rectX: number;
    rectY: number;
    rectW: number;
    rectH: number;
    active: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);
  const savingCommandRef = useRef(false);

  const editingCommandTarget = useMemo(
    () => (
      editingCommandService
        ? services.find((service) => service.name === editingCommandService) ?? null
        : null
    ),
    [editingCommandService, services],
  );

  const expanded = hoverPhase === "expanded"
    || pinned
    || confirmingQuit
    || editingGroupService !== null
    || editingCommandTarget !== null;
  const interactive = editingCommandTarget !== null || editingGroupService !== null;
  const prehovered = !expanded && hoverPhase === "prehover";
  const showingAlertPeek = !expanded && alertPeek !== null;
  const verticalCollapsed = isVerticalEdge(preferences.edge) && !expanded && !showingAlertPeek;

  useEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    clearHoverTimer();
    if (layoutTimerRef.current !== null) window.clearTimeout(layoutTimerRef.current);
    if (layoutVerifyTimerRef.current !== null) window.clearTimeout(layoutVerifyTimerRef.current);
    if (tickerTimerRef.current !== null) window.clearTimeout(tickerTimerRef.current);
    if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current);
  }, [clearHoverTimer]);

  // Reset transient interaction state and native layout cache whenever Island hides/re-activates.
  useEffect(() => {
    if (active) {
      lastLayoutKeyRef.current = "";
      return;
    }
    clearHoverTimer();
    if (layoutTimerRef.current !== null) {
      window.clearTimeout(layoutTimerRef.current);
      layoutTimerRef.current = null;
    }
    if (layoutVerifyTimerRef.current !== null) {
      window.clearTimeout(layoutVerifyTimerRef.current);
      layoutVerifyTimerRef.current = null;
    }
    hoveredRef.current = false;
    lastLayoutKeyRef.current = "";
    const rafId = window.requestAnimationFrame(() => {
      setHoverPhase("collapsed");
      setPinned(false);
      setConfirmingQuit(false);
      setQuitting(false);
      setEditingGroupService(null);
      setEditingCommandService(null);
      savingCommandRef.current = false;
      setFrozenOrder(null);
      setAlertPeek(null);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [active, clearHoverTimer]);

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Tick uptime smoothly only while expanded (zero idle CPU cost when collapsed).
  useEffect(() => {
    if (!expanded) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [expanded]);

  const scheduleCollapseIfUnhovered = useCallback(() => {
    if (!hoveredRef.current && !pinned) {
      clearHoverTimer();
      hoverTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current) return;
        setHoverPhase((current) => nextHoverPhase(current, "collapse_delay"));
      }, ISLAND_COLLAPSE_GRACE_MS);
    }
  }, [clearHoverTimer, pinned]);

  const dismissQuitConfirmation = useCallback(() => {
    setConfirmingQuit(false);
    scheduleCollapseIfUnhovered();
  }, [scheduleCollapseIfUnhovered]);

  const dismissCommandEditor = useCallback(() => {
    if (savingCommandRef.current) return;
    setEditingCommandService(null);
    scheduleCollapseIfUnhovered();
  }, [scheduleCollapseIfUnhovered]);

  // Escape cancels inline editors/confirmations first, otherwise collapses / unpins the expanded island.
  useEffect(() => {
    if (!expanded && !alertPeek) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (confirmingQuit && !quitting) {
          dismissQuitConfirmation();
          return;
        }
        if (editingCommandTarget !== null) {
          if (!savingCommandRef.current) {
            dismissCommandEditor();
          }
          return;
        }
        if (editingGroupService !== null) {
          setEditingGroupService(null);
          scheduleCollapseIfUnhovered();
          return;
        }
        setPinned(false);
        setConfirmingQuit(false);
        setEditingGroupService(null);
        setEditingCommandService(null);
        setAlertPeek(null);
        setHoverPhase("collapsed");
        setFrozenOrder(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    alertPeek,
    confirmingQuit,
    dismissCommandEditor,
    dismissQuitConfirmation,
    editingCommandTarget,
    editingGroupService,
    expanded,
    quitting,
    scheduleCollapseIfUnhovered,
  ]);

  // Track real-time service state transitions ("状态跟进").
  useEffect(() => {
    const nextMap = new Map<string, ServiceStatus>(
      services.map((service) => [service.name, service.status]),
    );
    const previous = previousStatusesRef.current;
    previousStatusesRef.current = nextMap;
    if (!previous) return;

    const events = diffServiceTransitions(previous, services);
    if (!events.length) return;

    const primary = events[0];
    setLiveTicker(primary);
    if (tickerTimerRef.current !== null) window.clearTimeout(tickerTimerRef.current);
    tickerTimerRef.current = window.setTimeout(() => {
      setLiveTicker((current) => (current?.id === primary.id ? null : current));
    }, TICKER_DURATION_MS);

    if (!expanded) {
      if (primary.kind === "failed") {
        setUnseenGlance("failed");
        if (preferences.auto_expand_on_failure) {
          setAlertPeek(primary);
          if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current);
          alertTimerRef.current = window.setTimeout(() => {
            if (!hoveredRef.current) {
              setAlertPeek((current) => (current?.id === primary.id ? null : current));
            }
          }, ALERT_PEEK_DURATION_MS);
        }
      } else if (primary.kind === "ready") {
        setUnseenGlance((current) => (current === "failed" ? "failed" : "ready"));
      }
    }
  }, [expanded, preferences.auto_expand_on_failure, services]);

  const rankedRotation = useMemo(() => rankIslandRotationServices(services), [services]);

  // Cycle active services in the collapsed pill (CodeIsland CompactBarRotation).
  useEffect(() => {
    if (expanded || rankedRotation.length <= 1) return;
    const timer = window.setInterval(() => {
      setRotationIndex((current) => (current + 1) % rankedRotation.length);
    }, ROTATION_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [expanded, rankedRotation.length]);

  const displayedPillService = useMemo(() => {
    if (!rankedRotation.length) return null;
    // Always pin urgent FAILED / STARTING / STOPPING service immediately to front.
    const urgent = rankedRotation[0];
    if (urgent.status === "FAILED" || urgent.status === "STARTING" || urgent.status === "STOPPING") {
      return urgent;
    }
    return rankedRotation[rotationIndex % rankedRotation.length] ?? urgent;
  }, [rankedRotation, rotationIndex]);

  const dotsModel = useMemo(() => buildCompactDotsModel(services, 6), [services]);

  const activeCount = useMemo(
    () => services.filter(isServiceActive).length,
    [services],
  );
  const failedCount = useMemo(
    () => services.filter(isServiceAttention).length,
    [services],
  );
  const relevantCount = activeCount + failedCount;

  const allScopeSections = useMemo(
    () => buildIslandGroupSections(services, groups, { scope }),
    [groups, scope, services],
  );

  // Reset invalid group filter if group disappears.
  const effectiveGroupFilter = useMemo(() => {
    if (groupFilter === null) return null;
    return allScopeSections.some((section) => section.key === groupFilter) ? groupFilter : null;
  }, [allScopeSections, groupFilter]);

  const allGroups = useMemo(
    () => [...new Set([
      ...groups,
      ...services.map((service) => service.group).filter((group): group is string => Boolean(group)),
    ])].sort((left, right) => left.localeCompare(right)),
    [groups, services],
  );

  const groupPositions = useMemo(() => {
    const grouped = new Map<string, NormalizedService[]>();
    for (const service of services) {
      const key = service.group ?? "__ungrouped__";
      const list = grouped.get(key) ?? [];
      list.push(service);
      grouped.set(key, list);
    }
    const positions = new Map<string, { index: number; total: number }>();
    for (const list of grouped.values()) {
      list.sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name));
      list.forEach((service, index) => {
        positions.set(service.name, { index, total: list.length });
      });
    }
    return positions;
  }, [services]);

  const visibleSections = useMemo(
    () => buildIslandGroupSections(services, groups, {
      scope,
      groupFilter: effectiveGroupFilter,
      frozenOrder,
    }),
    [effectiveGroupFilter, frozenOrder, groups, scope, services],
  );

  // Discrete native window layout profiles: resize OS window ONLY on collapsed/alert/expanded
  // or edge transitions, with self-healing against any out-of-sync native window bounds.
  useEffect(() => {
    if (!onLayoutChange || surface !== "window") return;
    if (layoutTimerRef.current !== null) {
      window.clearTimeout(layoutTimerRef.current);
      layoutTimerRef.current = null;
    }
    if (layoutVerifyTimerRef.current !== null) {
      window.clearTimeout(layoutVerifyTimerRef.current);
      layoutVerifyTimerRef.current = null;
    }

    const emitLayout = (
      nextExpanded: boolean,
      width: number,
      height: number,
      nextInteractive = false,
      force = false,
    ) => {
      const key = `${nextExpanded ? 1 : 0}:${nextInteractive ? 1 : 0}:${preferences.edge}:${width}x${height}`;
      if (!force && lastLayoutKeyRef.current === key) return;
      lastLayoutKeyRef.current = key;
      if (nextInteractive) {
        void onLayoutChange(nextExpanded, width, height, true);
      } else {
        void onLayoutChange(nextExpanded, width, height);
      }
    };

    if (expanded) {
      const clipped = viewport.width < EXPANDED_PANEL_WIDTH || viewport.height < 200;
      emitLayout(true, NATIVE_EXPANDED_WIDTH, NATIVE_EXPANDED_HEIGHT, interactive, clipped);
      // Self-heal if an in-flight native collapse raced and left the OS window smaller than expanded.
      if (clipped) {
        layoutVerifyTimerRef.current = window.setTimeout(() => {
          if (!expandedRef.current) return;
          if (window.innerWidth < EXPANDED_PANEL_WIDTH || window.innerHeight < 200) {
            emitLayout(true, NATIVE_EXPANDED_WIDTH, NATIVE_EXPANDED_HEIGHT, interactive, true);
          }
        }, 120);
      }
      return;
    }

    if (showingAlertPeek) {
      const clipped = viewport.width < ALERT_PEEK_WIDTH || viewport.height < ALERT_PEEK_HEIGHT;
      emitLayout(false, NATIVE_ALERT_WIDTH, NATIVE_ALERT_HEIGHT, false, clipped);
      return;
    }

    if (!active) return;

    const collapsedWidth = isVerticalEdge(preferences.edge)
      ? NATIVE_COLLAPSED_V_WIDTH
      : NATIVE_COLLAPSED_H_WIDTH;
    const collapsedHeight = isVerticalEdge(preferences.edge)
      ? NATIVE_COLLAPSED_V_HEIGHT
      : NATIVE_COLLAPSED_H_HEIGHT;

    if (!lastLayoutKeyRef.current) {
      emitLayout(false, collapsedWidth, collapsedHeight, false);
      return;
    }

    // Tighten the OS window only after the critically damped morph fully settles.
    layoutTimerRef.current = window.setTimeout(() => {
      if (expandedRef.current) return;
      emitLayout(false, collapsedWidth, collapsedHeight, false);
    }, reducedMotion ? 0 : 340);
  }, [
    active,
    expanded,
    interactive,
    onLayoutChange,
    preferences.edge,
    reducedMotion,
    showingAlertPeek,
    surface,
    viewport.height,
    viewport.width,
  ]);

  const updateScrollFades = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollHeight - el.clientHeight - el.scrollTop > 2;
    setScrollFade((current) => (
      current.top === top && current.bottom === bottom ? current : { top, bottom }
    ));
  }, []);

  // Measure expanded chrome + scroll content natural height for silky spring height morphing.
  useEffect(() => {
    if (!expanded) return;
    const chromeEl = expandedChromeRef.current;
    const contentEl = scrollContentRef.current;
    const scrollEl = scrollContainerRef.current;
    if (!chromeEl || !contentEl) return;

    const measure = () => {
      const chromeHeight = Math.ceil(chromeEl.getBoundingClientRect().height);
      const listHeight = Math.ceil(contentEl.getBoundingClientRect().height);
      const footerHeight = socketStatus !== "ok" ? 28 : 0;
      if (chromeHeight > 0 && listHeight > 0) {
        // 24px accounts for the concentric inset frame (mt-2.5 + mb-3) + shell border.
        const nextTotal = chromeHeight + listHeight + footerHeight + 24;
        setExpandedNaturalHeight((current) => (
          current !== null && Math.abs(current - nextTotal) <= 1 ? current : nextTotal
        ));
      }
      updateScrollFades();
    };

    const rafId = window.requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(chromeEl);
    observer.observe(contentEl);
    if (scrollEl) observer.observe(scrollEl);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [expanded, scope, effectiveGroupFilter, visibleSections.length, liveTicker, confirmingQuit, editingGroupService, socketStatus, updateScrollFades]);

  // Measure box only in browser overlay mode (native window mode uses discrete profiles above).
  useEffect(() => {
    if (surface !== "overlay") return;
    const element = shellRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const bounds = element.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const nextWidth = Math.ceil(bounds.width);
      const nextHeight = Math.ceil(bounds.height);
      setMeasuredBox((current) => (
        current && current.width === nextWidth && current.height === nextHeight
          ? current
          : { width: nextWidth, height: nextHeight }
      ));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [surface]);

  const handlePointerEnter = useCallback(() => {
    hoveredRef.current = true;
    clearHoverTimer();
    if (dragState) return;
    if (expanded) return;

    const delay = Math.max(0, preferences.hover_delay_ms);
    if (delay === 0) {
      setHoverPhase("expanded");
      setUnseenGlance(null);
      setAlertPeek(null);
      return;
    }

    setHoverPhase((current) => nextHoverPhase(current, "enter"));
    hoverTimerRef.current = window.setTimeout(() => {
      if (!hoveredRef.current) return;
      setHoverPhase((current) => nextHoverPhase(current, "expand_delay"));
      setUnseenGlance(null);
      setAlertPeek(null);
    }, delay);
  }, [clearHoverTimer, dragState, expanded, preferences.hover_delay_ms]);

  const handlePointerLeave = useCallback(() => {
    hoveredRef.current = false;
    clearHoverTimer();
    setFrozenOrder(null);
    if (pinned || confirmingQuit || editingGroupService !== null || editingCommandTarget !== null) return;

    if (hoverPhase === "prehover") {
      setHoverPhase((current) => nextHoverPhase(current, "leave"));
      return;
    }

    if (hoverPhase === "expanded") {
      hoverTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current) return;
        setHoverPhase((current) => nextHoverPhase(current, "collapse_delay"));
      }, ISLAND_COLLAPSE_GRACE_MS);
    }
  }, [clearHoverTimer, confirmingQuit, editingCommandTarget, editingGroupService, hoverPhase, pinned]);

  const handleCollapsedClick = useCallback(() => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    clearHoverTimer();
    setUnseenGlance(null);
    setAlertPeek(null);
    setHoverPhase("expanded");
  }, [clearHoverTimer]);

  const handleDragPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || isInteractiveTarget(event.target)) return;
    const rect = shellRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragOriginRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      rectX: rect.left,
      rectY: rect.top,
      rectW: rect.width,
      rectH: rect.height,
      active: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, []);

  const handleDragPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    const dx = event.clientX - origin.startX;
    const dy = event.clientY - origin.startY;
    if (!origin.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      origin.active = true;
      suppressNextClickRef.current = true;
      clearHoverTimer();
      setAlertPeek(null);
      if (!pinned) {
        setHoverPhase((current) => nextHoverPhase(current, "drag_start"));
      }
      if (surface === "window" && desktopSupported && onStartNativeDrag) {
        dragOriginRef.current = null;
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        onStartNativeDrag();
        return;
      }
    }

    const nextX = Math.min(Math.max(0, origin.rectX + dx), Math.max(0, viewport.width - origin.rectW));
    const nextY = Math.min(Math.max(0, origin.rectY + dy), Math.max(0, viewport.height - origin.rectH));
    const snapPreview = snapViewportRectToEdge(viewport, {
      x: nextX,
      y: nextY,
      width: origin.rectW,
      height: origin.rectH,
    });
    setDragState({
      x: nextX,
      y: nextY,
      width: origin.rectW,
      height: origin.rectH,
      previewEdge: snapPreview.edge,
    });
  }, [clearHoverTimer, desktopSupported, onStartNativeDrag, pinned, surface, viewport]);

  const finishBrowserDrag = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    dragOriginRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (!origin.active) return;

    setDragState((current) => {
      if (!current) return null;
      const snapped = snapViewportRectToEdge(viewport, {
        x: current.x,
        y: current.y,
        width: current.width,
        height: current.height,
      });
      void onUpdatePreferences({
        edge: snapped.edge,
        offset_ratio: snapped.offsetRatio,
      });
      return null;
    });
  }, [onUpdatePreferences, viewport]);

  const cycleEdge = useCallback(() => {
    const nextEdge = nextEdgeInCycle(preferences.edge);
    void onUpdatePreferences({ edge: nextEdge, offset_ratio: 0.5 });
  }, [onUpdatePreferences, preferences.edge]);

  const handleQuitAppClick = useCallback(() => {
    if (!onQuitApp || quitting) return;
    if (confirmingQuit) {
      dismissQuitConfirmation();
      return;
    }
    setConfirmingQuit(true);
  }, [confirmingQuit, dismissQuitConfirmation, onQuitApp, quitting]);

  const handleConfirmQuitApp = useCallback(() => {
    if (!onQuitApp || quitting) return;
    setQuitting(true);
    void Promise.resolve(onQuitApp())
      .then((result) => {
        if (result === false) {
          setQuitting(false);
          setConfirmingQuit(false);
        }
      })
      .catch(() => {
        setQuitting(false);
        setConfirmingQuit(false);
      });
  }, [onQuitApp, quitting]);

  const handleToggleGroupEditor = useCallback((serviceName: string) => {
    setEditingCommandService(null);
    setEditingGroupService((current) => (current === serviceName ? null : serviceName));
  }, []);

  const handleOpenCommandEditor = useCallback((serviceName: string) => {
    setEditingGroupService(null);
    setConfirmingQuit(false);
    setEditingCommandService((current) => (current === serviceName ? null : serviceName));
  }, []);

  const handleCommandSavingChange = useCallback((saving: boolean) => {
    savingCommandRef.current = saving;
  }, []);

  const handleSaveCommand = useCallback(async (
    command: string,
    options: { restart: boolean },
  ) => {
    if (!editingCommandTarget || !onUpdateService) return;
    await onUpdateService(editingCommandTarget.name, {
      group: editingCommandTarget.group,
      command,
      cwd: editingCommandTarget.cwd,
      env: editingCommandTarget.env,
      auto_start: editingCommandTarget.autoStart,
      stop_timeout: editingCommandTarget.stopTimeout,
    });
    savingCommandRef.current = false;
    setEditingCommandService(null);
    if (options.restart) {
      void onServiceAction(editingCommandTarget.name, "restart");
    }
    scheduleCollapseIfUnhovered();
  }, [editingCommandTarget, onServiceAction, onUpdateService, scheduleCollapseIfUnhovered]);

  const handleAssignGroup = useCallback(async (
    serviceName: string,
    targetGroup: string | null,
    position?: number,
  ) => {
    if (!onMoveService) return;
    await onMoveService(serviceName, targetGroup, position);
    if (position === undefined) {
      setEditingGroupService((current) => (current === serviceName ? null : current));
    }
  }, [onMoveService]);

  const handleCreateAndAssignGroup = useCallback(async (
    serviceName: string,
    groupName: string,
  ): Promise<string | null> => {
    if (!onCreateGroup || !onMoveService) return null;
    try {
      await onCreateGroup(groupName);
      await onMoveService(serviceName, groupName);
      setEditingGroupService((current) => (current === serviceName ? null : current));
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, [onCreateGroup, onMoveService]);

  const handleListPointerEnter = useCallback(() => {
    const currentIds = visibleSections.flatMap((section) => section.services.map((service) => service.name));
    if (currentIds.length) setFrozenOrder(currentIds);
  }, [visibleSections]);

  const handleListPointerLeave = useCallback(() => {
    setFrozenOrder(null);
  }, []);

  // Compute pill headline text & beacon status for collapsed bar.
  const pillBeaconStatus: ServiceStatus = useMemo(() => {
    if (failedCount > 0) return "FAILED";
    if (displayedPillService) return displayedPillService.status;
    return "STOPPED";
  }, [displayedPillService, failedCount]);

  const pillHeadline = useMemo(() => {
    if (liveTicker && !expanded) {
      if (liveTicker.kind === "ready") return `${liveTicker.service} 已就绪`;
      if (liveTicker.kind === "failed") return `${liveTicker.service} 异常退出`;
      if (liveTicker.kind === "starting") return `${liveTicker.service} 启动中`;
      if (liveTicker.kind === "stopping") return `${liveTicker.service} 停止中`;
    }
    if (displayedPillService) {
      if (displayedPillService.status === "FAILED") {
        return `${displayedPillService.name} · 异常`;
      }
      if (displayedPillService.status === "STARTING") {
        return `${displayedPillService.name} · 启动中`;
      }
      if (displayedPillService.status === "STOPPING") {
        return `${displayedPillService.name} · 停止中`;
      }
      return displayedPillService.name;
    }
    return services.length ? "服务待机" : "暂无服务";
  }, [displayedPillService, expanded, liveTicker, services.length]);

  const pillGroupHint = useMemo(() => {
    if (!displayedPillService || (liveTicker && !expanded)) return null;
    return displayedPillService.group ?? null;
  }, [displayedPillService, expanded, liveTicker]);

  const maxExpandedHeight = useMemo(() => {
    if (surface === "window") {
      // Reserve 32px inside the native 564px window (or screen-clamped height) for bottom shadow & margin.
      return Math.min(532, Math.max(240, viewport.height > 200 ? viewport.height - 32 : 532));
    }
    return Math.min(532, Math.max(240, viewport.height - 32));
  }, [surface, viewport.height]);

  const estimatedExpandedHeight = useMemo(() => {
    const filterBar = allScopeSections.length > 1 ? 30 : 0;
    const tickerBar = liveTicker ? 34 : 0;
    const quitBar = confirmingQuit ? 58 : 0;
    const disconnectBar = socketStatus !== "ok" ? 28 : 0;
    if (visibleSections.length === 0) {
      return Math.min(maxExpandedHeight, 198 + filterBar + tickerBar + quitBar + disconnectBar);
    }
    const rowsHeight = visibleSections.reduce(
      (sum, section) => sum + 34 + section.services.length * 56 + 8,
      0,
    );
    return Math.min(maxExpandedHeight, Math.max(196, 68 + filterBar + tickerBar + quitBar + disconnectBar + rowsHeight));
  }, [allScopeSections.length, confirmingQuit, liveTicker, maxExpandedHeight, socketStatus, visibleSections]);

  const targetExpandedHeight = Math.min(
    maxExpandedHeight,
    Math.max(
      editingCommandTarget ? COMMAND_POPOVER_MIN_HEIGHT : 180,
      expandedNaturalHeight ?? estimatedExpandedHeight,
    ),
  );

  // Overlay viewport docking coordinates (used in browser fallback or web preview).
  const overlayEstimatedWidth = expanded
    ? EXPANDED_PANEL_WIDTH
    : showingAlertPeek
      ? ALERT_PEEK_WIDTH
      : verticalCollapsed
        ? COLLAPSED_VERTICAL_WIDTH
        : COLLAPSED_HORIZONTAL_WIDTH;
  const overlayEstimatedHeight = expanded
    ? targetExpandedHeight
    : showingAlertPeek
      ? ALERT_PEEK_HEIGHT
      : verticalCollapsed
        ? COLLAPSED_VERTICAL_HEIGHT
        : COLLAPSED_HORIZONTAL_HEIGHT;

  const overlayWidth = measuredBox?.width ?? overlayEstimatedWidth;
  const overlayHeight = measuredBox?.height ?? overlayEstimatedHeight;

  const dockedOverlayPos = useMemo(
    () => computeViewportDockPosition(
      viewport,
      preferences.edge,
      preferences.offset_ratio,
      overlayWidth,
      overlayHeight,
    ),
    [overlayHeight, overlayWidth, preferences.edge, preferences.offset_ratio, viewport],
  );

  const shellWidth = expanded
    ? EXPANDED_PANEL_WIDTH
    : showingAlertPeek
      ? ALERT_PEEK_WIDTH
      : verticalCollapsed
        ? COLLAPSED_VERTICAL_WIDTH
        : COLLAPSED_HORIZONTAL_WIDTH;

  const shellHeight = expanded
    ? targetExpandedHeight
    : showingAlertPeek
      ? ALERT_PEEK_HEIGHT
      : verticalCollapsed
        ? COLLAPSED_VERTICAL_HEIGHT
        : COLLAPSED_HORIZONTAL_HEIGHT;

  const windowAlignClass = useMemo(() => {
    switch (preferences.edge) {
      case "bottom":
        return "items-end justify-center";
      case "left":
        return "items-center justify-start";
      case "right":
        return "items-center justify-end";
      default:
        return "items-start justify-center";
    }
  }, [preferences.edge]);

  const islandBody = (
    <motion.div
      ref={shellRef}
      role="region"
      aria-label="Service Console 灵动岛"
      data-island-surface={surface}
      data-island-edge={preferences.edge}
      data-island-phase={expanded ? "expanded" : hoverPhase}
      data-island-pinned={String(pinned)}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handleDragPointerDown}
      onPointerMove={handleDragPointerMove}
      onPointerUp={finishBrowserDrag}
      onPointerCancel={finishBrowserDrag}
      initial={false}
      animate={{
        width: shellWidth,
        height: shellHeight,
        scaleX: !reducedMotion && prehovered ? (verticalCollapsed ? 1.07 : 1.024) : 1,
        scaleY: !reducedMotion && prehovered ? (verticalCollapsed ? 1.02 : 1.04) : 1,
      }}
      transition={
        reducedMotion
          ? { duration: 0 }
          : {
              width: { type: "spring", stiffness: 440, damping: 36, mass: 0.68 },
              height: { type: "spring", stiffness: 440, damping: 36, mass: 0.68 },
              scaleX: { type: "spring", stiffness: 560, damping: 36, mass: 0.6 },
              scaleY: { type: "spring", stiffness: 560, damping: 36, mass: 0.6 },
            }
      }
      style={{
        transformOrigin: transformOriginForEdge(preferences.edge),
      }}
      className={cn(
        "island-shell relative select-none",
        !expanded && "island-shell-collapsed cursor-grab active:cursor-grabbing",
        dockedRadiusClass(preferences.edge, expanded),
      )}
    >
      {!dragState ? <EdgeShoulders edge={preferences.edge} expanded={expanded} /> : null}

      <div className={cn("relative h-full w-full overflow-hidden", dockedInnerRadiusClass(preferences.edge, expanded))}>
        {/* Collapsed vertical capsule (fixed intrinsic size anchored to docked edge so icons never sweep during morph) */}
        {verticalCollapsed ? (
          <motion.button
            key="island-collapsed-vertical"
            type="button"
            data-island-collapsed-trigger
            aria-label={`展开灵动岛，${dotsModel.summary}`}
            onClick={handleCollapsedClick}
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { duration: reducedMotion ? 0 : 0.14, delay: reducedMotion ? 0 : 0.06, ease: [0.22, 1, 0.36, 1] },
            }}
            style={{ width: COLLAPSED_VERTICAL_WIDTH, height: COLLAPSED_VERTICAL_HEIGHT }}
            className={cn(
              "absolute top-1/2 flex -translate-y-1/2 flex-col items-center justify-between px-1.5 py-3 text-center outline-none focus-visible:ring-2 focus-visible:ring-white/40",
              preferences.edge === "right" ? "right-0" : "left-0",
            )}
          >
            <StatusBeacon status={pillBeaconStatus} size="md" />
            <div className="flex flex-col items-center gap-0.5 font-mono text-[10px] leading-none tabular-nums">
              <span className="font-semibold text-[var(--island-ink)]">{activeCount}</span>
              <span className="h-px w-3 bg-white/20" aria-hidden="true" />
              <span className="text-[9px] text-[var(--island-ink-muted)]">{services.length}</span>
            </div>
            {preferences.show_compact_dots ? (
              <div className="flex flex-col items-center gap-1" title={dotsModel.summary}>
                {dotsModel.dots.slice(0, 5).map((dot) => (
                  <span
                    key={dot.name}
                    className={cn("size-1.5 rounded-full", dot.pulsing && "animate-pulse")}
                    style={{
                      backgroundColor: dot.filled ? statusDotColor(dot.status) : "transparent",
                      border: dot.filled ? undefined : "1px solid rgba(245,247,250,0.4)",
                    }}
                  />
                ))}
              </div>
            ) : null}
            <GripVertical className="size-3 text-white/30" aria-hidden="true" />
          </motion.button>
        ) : null}

        {/* Collapsed horizontal Dynamic Island pill (fixed intrinsic size centered on top/bottom bezel) */}
        {!expanded && !verticalCollapsed && !showingAlertPeek ? (
          <motion.button
            key="island-collapsed-horizontal"
            type="button"
            data-island-collapsed-trigger
            aria-label={`展开灵动岛，${pillHeadline}，${dotsModel.summary}`}
            onClick={handleCollapsedClick}
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { duration: reducedMotion ? 0 : 0.14, delay: reducedMotion ? 0 : 0.06, ease: [0.22, 1, 0.36, 1] },
            }}
            style={{ width: COLLAPSED_HORIZONTAL_WIDTH, height: COLLAPSED_HORIZONTAL_HEIGHT }}
            className={cn(
              "absolute left-1/2 flex -translate-x-1/2 items-center justify-between gap-2.5 px-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-white/40",
              preferences.edge === "bottom" ? "bottom-0" : "top-0",
            )}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <StatusBeacon status={pillBeaconStatus} size="sm" />
              <MorphLabel
                value={pillHeadline}
                className={cn(
                  "text-[11px] font-medium tracking-tight",
                  pillBeaconStatus === "FAILED" && "text-[var(--island-crimson)]",
                  (pillBeaconStatus === "STARTING" || pillBeaconStatus === "STOPPING") && "text-[var(--island-amber)]",
                  liveTicker?.kind === "ready" && "text-[var(--island-emerald)]",
                )}
              />
              {pillGroupHint ? (
                <span className="hidden shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] text-[var(--island-ink-muted)] sm:inline-block">
                  {pillGroupHint}
                </span>
              ) : null}
            </span>

            <span className="flex shrink-0 items-center gap-2">
              {unseenGlance ? (
                <span
                  data-island-glance={unseenGlance}
                  className="size-1.5 rounded-full"
                  style={{
                    backgroundColor: unseenGlance === "failed" ? "var(--island-crimson)" : "var(--island-emerald)",
                    boxShadow: unseenGlance === "failed"
                      ? "0 0 8px var(--island-crimson)"
                      : "0 0 8px var(--island-emerald)",
                  }}
                  aria-hidden="true"
                />
              ) : null}
              {preferences.show_compact_dots && dotsModel.dots.length > 0 ? (
                <span className="flex items-center gap-1" title={dotsModel.summary} aria-hidden="true">
                  {dotsModel.dots.map((dot) => (
                    <span
                      key={dot.name}
                      className={cn("size-1.5 rounded-full", dot.pulsing && "animate-pulse")}
                      style={{
                        backgroundColor: dot.filled ? statusDotColor(dot.status) : "transparent",
                        border: dot.filled ? undefined : "1px solid rgba(245,247,250,0.4)",
                      }}
                    />
                  ))}
                  {dotsModel.overflow > 0 ? (
                    <span className="font-mono text-[9px] text-[var(--island-ink-muted)]">
                      +{dotsModel.overflow}
                    </span>
                  ) : null}
                </span>
              ) : null}
              <span className="font-mono text-[10px] font-medium tabular-nums text-[var(--island-ink-muted)]">
                <span className="text-[var(--island-ink)]">{activeCount}</span>/{services.length}
              </span>
            </span>
          </motion.button>
        ) : null}

        {/* Transient Live Activity Alert Peek on service failure ("状态跟进") */}
        {showingAlertPeek && alertPeek ? (
          <motion.div
            key="island-alert-peek"
            data-island-alert-peek={alertPeek.service}
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: reducedMotion ? 0 : 0.14 } }}
            style={{ width: ALERT_PEEK_WIDTH, height: ALERT_PEEK_HEIGHT }}
            className={cn(
              "absolute flex flex-col justify-center gap-1.5 px-3.5 py-2.5",
              preferences.edge === "left" && "top-1/2 left-0 -translate-y-1/2",
              preferences.edge === "right" && "top-1/2 right-0 -translate-y-1/2",
              preferences.edge === "top" && "top-0 left-1/2 -translate-x-1/2",
              preferences.edge === "bottom" && "bottom-0 left-1/2 -translate-x-1/2",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="size-3.5 shrink-0 text-[var(--island-crimson)]" aria-hidden="true" />
                <strong className="truncate text-[12px] font-semibold text-[var(--island-ink)]">
                  {alertPeek.service}
                </strong>
                {alertPeek.group ? (
                  <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] text-[var(--island-ink-muted)]">
                    {alertPeek.group}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  data-no-drag="true"
                  onClick={() => {
                    setAlertPeek(null);
                    void onServiceAction(alertPeek.service, "restart");
                  }}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-[var(--island-crimson)]/20 px-2.5 text-[10px] font-medium text-[#ff7b72] transition-colors hover:bg-[var(--island-crimson)]/35"
                >
                  <RotateCw className="size-3" aria-hidden="true" />
                  快速重启
                </button>
                <button
                  type="button"
                  data-no-drag="true"
                  aria-label="关闭异常提醒"
                  onClick={() => setAlertPeek(null)}
                  className="grid size-6 cursor-pointer place-items-center rounded-full text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="size-3" />
                </button>
              </div>
            </div>
            <p className="truncate pl-5.5 text-[10px] text-[var(--island-ink-muted)]">
              {alertPeek.summary}：{alertPeek.detail}
            </p>
          </motion.div>
        ) : null}

        {/* Expanded Grouped Service Control Panel (fixed inner width anchored to docked bezel prevents rewrap or drift during morph) */}
        <AnimatePresence initial={false}>
          {expanded ? (
            <motion.div
              key="island-expanded"
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{
                opacity: 1,
                transition: { duration: reducedMotion ? 0 : 0.16, delay: reducedMotion ? 0 : 0.03, ease: [0.22, 1, 0.36, 1] },
              }}
              exit={{
                opacity: 0,
                transition: { duration: reducedMotion ? 0 : 0.1, ease: [0.22, 1, 0.36, 1] },
              }}
              style={{ width: EXPANDED_PANEL_WIDTH }}
              className={cn(
                "absolute inset-y-0 flex flex-col overflow-hidden",
                preferences.edge === "left" && "left-0",
                preferences.edge === "right" && "right-0",
                (preferences.edge === "top" || preferences.edge === "bottom") && "left-1/2 -translate-x-1/2",
              )}
            >
              <div ref={expandedChromeRef} className="shrink-0">
                {/* Header & Drag Handle */}
                <header className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-[var(--island-ink-muted)]" title="拖拽吸附至屏幕边缘">
                  <GripHorizontal className="size-3.5 cursor-grab opacity-60" aria-hidden="true" />
                  <StatusBeacon status={pillBeaconStatus} size="sm" />
                </span>
                <div
                  role="tablist"
                  aria-label="服务视图范围"
                  className="inline-flex items-center rounded-full bg-white/[0.07] p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    data-no-drag="true"
                    aria-selected={scope === "active"}
                    onClick={() => {
                      setScope("active");
                      setGroupFilter(null);
                    }}
                    className={cn(
                      "cursor-pointer rounded-full px-2.5 py-0.5 text-[10px] font-medium transition-colors",
                      scope === "active"
                        ? "bg-white text-[#050507]"
                        : "text-white/65 hover:text-white",
                    )}
                  >
                    活跃 {relevantCount}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-no-drag="true"
                    aria-selected={scope === "all"}
                    onClick={() => {
                      setScope("all");
                      setGroupFilter(null);
                    }}
                    className={cn(
                      "cursor-pointer rounded-full px-2.5 py-0.5 text-[10px] font-medium transition-colors",
                      scope === "all"
                        ? "bg-white text-[#050507]"
                        : "text-white/65 hover:text-white",
                    )}
                  >
                    全部 {services.length}
                  </button>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  data-no-drag="true"
                  aria-label={pinned ? "取消固定展开" : "固定展开灵动岛"}
                  aria-pressed={pinned}
                  title={pinned ? "取消固定展开" : "固定展开"}
                  onClick={() => setPinned((value) => !value)}
                  className={cn(
                    "grid size-6 cursor-pointer place-items-center rounded-full transition-colors",
                    pinned
                      ? "bg-white/20 text-white"
                      : "text-white/55 hover:bg-white/10 hover:text-white",
                  )}
                >
                  {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                </button>
                <button
                  type="button"
                  data-no-drag="true"
                  aria-label={`切换吸附位置（当前：${islandEdgeLabel(preferences.edge)}）`}
                  title={`吸附位置：${islandEdgeLabel(preferences.edge)}（点击切换或拖拽）`}
                  onClick={cycleEdge}
                  className="grid size-6 cursor-pointer place-items-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <EdgeIcon edge={preferences.edge} className="size-3.5" />
                </button>
                {jenkinsEnabled && onOpenJenkins ? (
                  <button
                    type="button"
                    data-no-drag="true"
                    data-island-action="open-jenkins"
                    aria-label="打开 Jenkins 工作台"
                    title="打开 Jenkins 工作台（附属能力）"
                    onClick={onOpenJenkins}
                    className="grid size-6 cursor-pointer place-items-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Workflow className="size-3.5" />
                  </button>
                ) : null}
                {onOpenSettings ? (
                  <button
                    type="button"
                    data-no-drag="true"
                    data-island-action="open-settings"
                    aria-label="打开设置"
                    title="打开设置"
                    onClick={() => onOpenSettings({ view: "general" })}
                    className="grid size-6 cursor-pointer place-items-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Settings className="size-3.5" />
                  </button>
                ) : null}
                {onQuitApp ? (
                  <>
                    <span className="mx-0.5 h-3.5 w-px bg-white/12" aria-hidden="true" />
                    <button
                      type="button"
                      data-no-drag="true"
                      data-island-action="quit-app"
                      disabled={quitting}
                      aria-expanded={confirmingQuit}
                      aria-label="关闭 Service Console"
                      title="关闭 Service Console（需确认）"
                      onClick={handleQuitAppClick}
                      className={cn(
                        "grid size-6 cursor-pointer place-items-center rounded-full transition-colors disabled:opacity-45",
                        confirmingQuit
                          ? "bg-[var(--island-crimson)]/25 text-[#ff7b72]"
                          : "text-white/55 hover:bg-[var(--island-crimson)]/25 hover:text-[#ff7b72]",
                      )}
                    >
                      {quitting ? (
                        <LoaderCircle className="size-3.5 animate-spin text-[#ff7b72]" />
                      ) : (
                        <Power className="size-3.5" />
                      )}
                    </button>
                  </>
                ) : onExitIsland ? (
                  <button
                    type="button"
                    data-no-drag="true"
                    aria-label="关闭灵动岛预览"
                    title="关闭灵动岛预览"
                    onClick={onExitIsland}
                    className="grid size-6 cursor-pointer place-items-center rounded-full text-white/55 transition-colors hover:bg-[var(--island-crimson)]/25 hover:text-[#ff7b72]"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
            </header>

            {/* Inline exit confirmation bar so quitting always requires explicit confirmation */}
            <AnimatePresence initial={false}>
              {confirmingQuit && onQuitApp ? (
                <motion.div
                  key="island-quit-confirm"
                  role="alertdialog"
                  aria-label="确认退出 Service Console"
                  initial={reducedMotion ? false : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: reducedMotion ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden px-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-2.5 rounded-[14px] border border-white/[0.08] bg-[var(--island-surface)] px-3 py-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <StatusBeacon status="FAILED" size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-semibold tracking-tight text-[var(--island-ink)]">
                          确认退出 Service Console？
                        </p>
                        <p className="mt-0.5 truncate text-[10px] text-[var(--island-ink-muted)]">
                          {activeCount > 0
                            ? `将停止当前 ${activeCount} 个活跃服务并退出托盘运行`
                            : "将完全退出程序并从系统托盘移除"}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        data-no-drag="true"
                        disabled={quitting}
                        onClick={dismissQuitConfirmation}
                        className="h-6 cursor-pointer rounded-full bg-white/10 px-2.5 text-[10px] font-medium text-white/85 transition-colors hover:bg-white/18 hover:text-white disabled:opacity-40"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        data-no-drag="true"
                        data-island-action="confirm-quit-app"
                        disabled={quitting}
                        onClick={handleConfirmQuitApp}
                        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-[var(--island-crimson)]/22 px-2.5 text-[10px] font-semibold text-[#ff7b72] ring-1 ring-[var(--island-crimson)]/35 transition-colors hover:bg-[var(--island-crimson)] hover:text-white hover:ring-[var(--island-crimson)] disabled:opacity-50"
                      >
                        {quitting ? <LoaderCircle className="size-3 animate-spin" /> : <Power className="size-3" />}
                        <span>{quitting ? "退出中…" : "确认退出"}</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>

            {/* Live transition follow-up strip (only visible briefly during state transitions) */}
            <AnimatePresence initial={false}>
              {liveTicker ? (
                <motion.div
                  key={liveTicker.id}
                  initial={reducedMotion ? false : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden px-3.5"
                >
                  <div
                    role="status"
                    className={cn(
                      "mb-2 flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[10px]",
                      liveTicker.kind === "failed"
                        ? "bg-[var(--island-crimson)]/15 text-[#ff8982]"
                        : liveTicker.kind === "ready"
                          ? "bg-[var(--island-emerald)]/12 text-[#6ee787]"
                          : "bg-white/[0.06] text-white/80",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {liveTicker.kind === "failed" ? (
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                      ) : liveTicker.kind === "ready" ? (
                        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <LoaderCircle className="size-3 shrink-0 animate-spin" aria-hidden="true" />
                      )}
                      <strong className="truncate font-medium">{liveTicker.service}</strong>
                      <span className="shrink-0 opacity-85">{liveTicker.summary}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[9px] opacity-75">{liveTicker.detail}</span>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>

            {/* Group filter strip when 2+ groups are visible */}
            {allScopeSections.length > 1 ? (
              <div
                className="no-visible-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto px-3.5 pb-2"
                role="group"
                aria-label="按分组筛选"
              >
                <button
                  type="button"
                  data-no-drag="true"
                  aria-pressed={effectiveGroupFilter === null}
                  onClick={() => setGroupFilter(null)}
                  className={cn(
                    "shrink-0 cursor-pointer rounded-full px-2.5 py-0.5 text-[10px] font-medium transition-colors",
                    effectiveGroupFilter === null
                      ? "bg-white/18 text-white"
                      : "bg-white/[0.05] text-white/55 hover:bg-white/10 hover:text-white/85",
                  )}
                >
                  全部分组
                </button>
                {allScopeSections.map((section) => {
                  const selected = effectiveGroupFilter === section.key;
                  return (
                    <button
                      key={section.key}
                      type="button"
                      data-no-drag="true"
                      aria-pressed={selected}
                      onClick={() => setGroupFilter(selected ? null : section.key)}
                      className={cn(
                        "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-medium transition-colors",
                        selected
                          ? "bg-white/18 text-white"
                          : "bg-white/[0.05] text-white/60 hover:bg-white/10 hover:text-white/90",
                      )}
                    >
                      <span
                        className="size-1.5 rounded-full"
                        style={{ backgroundColor: section.accent }}
                        aria-hidden="true"
                      />
                      <span>{section.label}</span>
                      <span className="font-mono text-[9px] opacity-70">{section.services.length}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Dashed divider matching CodeIsland aesthetic */}
            <div className="mx-3.5 border-t border-dashed border-white/12" aria-hidden="true" />
              </div>

            {/* Concentric rounded scroll viewport: always maintains 12px obsidian bezel from outer 24px corners */}
            <div className="relative mx-3 mt-2.5 mb-3 flex min-h-0 flex-1 overflow-hidden rounded-[14px]">
              <div
                ref={scrollContainerRef}
                onScroll={updateScrollFades}
                className="island-scroll min-h-0 w-full flex-1 overflow-y-auto"
                onPointerEnter={handleListPointerEnter}
                onPointerLeave={handleListPointerLeave}
              >
                <div ref={scrollContentRef} className="space-y-2">
              {visibleSections.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-[var(--island-surface)] px-4 py-7 text-center">
                  <p className="text-[12px] font-medium text-white/80">
                    {services.length === 0 ? "暂无已配置服务" : "当前没有活跃服务"}
                  </p>
                  <p className="text-[10px] text-[var(--island-ink-muted)]">
                    {services.length === 0
                      ? "在设置页添加服务后，即可在此快速启停和调整分组。"
                      : "切换到“全部”即可直接启动已配置的服务。"}
                  </p>
                  {services.length > 0 && scope === "active" ? (
                    <button
                      type="button"
                      data-no-drag="true"
                      onClick={() => setScope("all")}
                      className="mt-1 cursor-pointer rounded-full bg-white/12 px-3 py-1 text-[10px] font-medium text-white transition-colors hover:bg-white/20"
                    >
                      查看全部 {services.length} 个服务
                    </button>
                  ) : onOpenSettings ? (
                    <button
                      type="button"
                      data-no-drag="true"
                      onClick={() => onOpenSettings({ view: "services" })}
                      className="mt-1 cursor-pointer rounded-full bg-white/12 px-3 py-1 text-[10px] font-medium text-white transition-colors hover:bg-white/20"
                    >
                      前往设置添加服务
                    </button>
                  ) : null}
                </div>
              ) : (
                visibleSections.map((section) => {
                  const groupBusy = section.group !== null && (
                    busyGroups.has(section.group)
                    || section.services.some((service) => busyServices.has(service.name))
                  );
                  return (
                    <section
                      key={section.key}
                      data-island-group={section.label}
                      aria-label={`分组 ${section.label}`}
                      className="overflow-hidden rounded-[14px] border border-white/[0.07] bg-[var(--island-surface)]"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-1.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: section.accent }}
                            aria-hidden="true"
                          />
                          <h3 className="truncate text-[11px] font-semibold tracking-tight text-white/95">
                            {section.label}
                          </h3>
                          <span className="shrink-0 font-mono text-[9px] tabular-nums text-[var(--island-ink-muted)]">
                            {section.activeCount}/{section.totalCount}
                          </span>
                          {section.failedCount > 0 ? (
                            <span className="shrink-0 rounded-full bg-[var(--island-crimson)]/20 px-1.5 py-0.5 text-[9px] font-medium text-[#ff8982]">
                              {section.failedCount} 异常
                            </span>
                          ) : null}
                        </div>

                        {section.group ? (
                          <div className="flex shrink-0 items-center gap-0.5">
                            {section.canRestartGroup ? (
                              <button
                                type="button"
                                data-no-drag="true"
                                disabled={groupBusy}
                                aria-label={`重启分组 ${section.group}`}
                                title={scope === "active" ? `重启 ${section.group} 中的活跃服务` : `重启分组 ${section.group}`}
                                onClick={() => void onGroupAction(section.group!, "restart", { activeOnly: scope === "active" })}
                                className="grid size-6 cursor-pointer place-items-center rounded-md text-white/60 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-35"
                              >
                                <RotateCw className={cn("size-3", groupBusy && "animate-spin")} />
                              </button>
                            ) : null}
                            {section.canStartGroup ? (
                              <button
                                type="button"
                                data-no-drag="true"
                                disabled={groupBusy}
                                aria-label={`启动分组 ${section.group}`}
                                title={`启动分组 ${section.group}`}
                                onClick={() => void onGroupAction(section.group!, "start")}
                                className="grid size-6 cursor-pointer place-items-center rounded-md text-white/60 transition-colors hover:bg-[var(--island-emerald)]/15 hover:text-[var(--island-emerald)] disabled:opacity-35"
                              >
                                <Play className="size-3" />
                              </button>
                            ) : null}
                            {section.canStopGroup ? (
                              <button
                                type="button"
                                data-no-drag="true"
                                disabled={groupBusy}
                                aria-label={`停止分组 ${section.group}`}
                                title={`停止分组 ${section.group}`}
                                onClick={() => void onGroupAction(section.group!, "stop")}
                                className="grid size-6 cursor-pointer place-items-center rounded-md text-white/60 transition-colors hover:bg-[var(--island-crimson)]/15 hover:text-[#ff7b72] disabled:opacity-35"
                              >
                                <Square className="size-3" />
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      <div className="divide-y divide-white/[0.05]">
                        {section.services.map((service) => {
                          const uptime = currentUptime(service, now);
                          const pos = groupPositions.get(service.name) ?? { index: 0, total: 1 };
                          return (
                            <IslandServiceRow
                              key={service.name}
                              service={service}
                              busy={busyServices.has(service.name)}
                              uptimeText={uptime !== null ? formatDuration(uptime) : null}
                              allGroups={allGroups}
                              editingGroup={editingGroupService === service.name}
                              editingCommand={editingCommandTarget?.name === service.name}
                              groupPosition={pos.index}
                              groupTotal={pos.total}
                              onServiceAction={onServiceAction}
                              onOpenCommandEditor={handleOpenCommandEditor}
                              onToggleGroupEditor={onMoveService ? handleToggleGroupEditor : undefined}
                              onAssignGroup={onMoveService ? handleAssignGroup : undefined}
                              onCreateAndAssignGroup={onCreateGroup && onMoveService ? handleCreateAndAssignGroup : undefined}
                            />
                          );
                        })}
                      </div>
                    </section>
                  );
                })
              )}
                </div>
              </div>
              <div
                aria-hidden="true"
                className={cn(
                  "island-scroll-fade-top pointer-events-none absolute inset-x-0 top-0 h-4 transition-opacity duration-150",
                  scrollFade.top ? "opacity-100" : "opacity-0",
                )}
              />
              <div
                aria-hidden="true"
                className={cn(
                  "island-scroll-fade-bottom pointer-events-none absolute inset-x-0 bottom-0 h-6 transition-opacity duration-150",
                  scrollFade.bottom ? "opacity-100" : "opacity-0",
                )}
              />
            </div>

            {socketStatus !== "ok" ? (
              <div className="shrink-0 border-t border-white/[0.08] px-3.5 py-1.5 text-[10px] text-[var(--island-amber)]">
                {socketStatus === "pending" ? "正在连接实时状态流…" : "实时连接已断开，正在重连…"}
              </div>
            ) : null}

            {editingCommandTarget ? (
              <IslandCommandPopover
                key={editingCommandTarget.name}
                service={editingCommandTarget}
                busy={busyServices.has(editingCommandTarget.name)}
                canEdit={Boolean(onUpdateService)}
                onClose={dismissCommandEditor}
                onSavingChange={handleCommandSavingChange}
                onSave={handleSaveCommand}
              />
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
      </div>
    </motion.div>
  );

  if (surface === "window") {
    return (
      <div className={cn("flex h-screen w-screen overflow-hidden bg-transparent", windowAlignClass)}>
        {islandBody}
      </div>
    );
  }

  // Browser overlay mode: pin the docked edge directly at 0px so expand/collapse springs
  // never detach from the right or bottom bezel mid-frame.
  const overlayAnchorStyle = dragState
    ? { left: dragState.x, top: dragState.y }
    : preferences.edge === "top"
      ? { top: 0, left: dockedOverlayPos.x }
      : preferences.edge === "bottom"
        ? { bottom: 0, left: dockedOverlayPos.x }
        : preferences.edge === "left"
          ? { left: 0, top: dockedOverlayPos.y }
          : { right: 0, top: dockedOverlayPos.y };

  return (
    <>
      {dragState ? (
        <div
          aria-hidden="true"
          data-island-snap-preview={dragState.previewEdge}
          className={cn(
            "pointer-events-none fixed z-[90] bg-white/35 shadow-[0_0_20px_rgba(255,255,255,0.45)] transition-all",
            dragState.previewEdge === "top" && "inset-x-8 top-0 h-1 rounded-b-full",
            dragState.previewEdge === "bottom" && "inset-x-8 bottom-0 h-1 rounded-t-full",
            dragState.previewEdge === "left" && "inset-y-8 left-0 w-1 rounded-r-full",
            dragState.previewEdge === "right" && "inset-y-8 right-0 w-1 rounded-l-full",
          )}
        />
      ) : null}
      <div
        className={cn(
          "fixed z-[100]",
          !dragState && !reducedMotion && "transition-[left,top] duration-200 ease-out",
        )}
        style={overlayAnchorStyle}
      >
        {islandBody}
      </div>
    </>
  );
}
