import type {
  IslandEdge,
  IslandPreferences,
  NormalizedService,
  ServiceStatus,
} from "./types";

export const DEFAULT_ISLAND_PREFERENCES: IslandPreferences = {
  edge: "top",
  offset_ratio: 0.5,
  hover_delay_ms: 220,
  auto_expand_on_failure: true,
  hide_main_window: false,
  show_compact_dots: true,
};

export const ISLAND_COLLAPSE_GRACE_MS = 420;
export const ISLAND_MAGNETIC_CENTER_PX = 72;

export type IslandHoverPhase = "collapsed" | "prehover" | "expanded";
export type IslandHoverEvent =
  | "enter"
  | "leave"
  | "expand_delay"
  | "collapse_delay"
  | "click_open"
  | "click_close"
  | "drag_start";

export type IslandScope = "active" | "all";

export interface IslandGroupSection {
  key: string;
  group: string | null;
  label: string;
  accent: string;
  services: NormalizedService[];
  activeCount: number;
  failedCount: number;
  transitioningCount: number;
  totalCount: number;
  canStartGroup: boolean;
  canStopGroup: boolean;
  canRestartGroup: boolean;
}

export interface CompactStatusDot {
  name: string;
  status: ServiceStatus;
  filled: boolean;
  pulsing: boolean;
}

export interface CompactDotsModel {
  dots: CompactStatusDot[];
  overflow: number;
  summary: string;
}

export interface IslandLiveEvent {
  id: string;
  service: string;
  group: string | null;
  kind: "failed" | "ready" | "starting" | "stopping" | "stopped";
  summary: string;
  detail: string;
  urgent: boolean;
  timestamp: number;
}

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

const GROUP_ACCENT_PALETTE = [
  "#38BDF8", // sky
  "#A78BFA", // violet
  "#34D399", // emerald
  "#FB923C", // orange
  "#F472B6", // pink
  "#FACC15", // yellow
] as const;

export function islandEdgeLabel(edge: IslandEdge): string {
  switch (edge) {
    case "top":
      return "顶部吸附";
    case "left":
      return "左侧吸附";
    case "right":
      return "右侧吸附";
    case "bottom":
      return "底部吸附";
  }
}

export function isVerticalEdge(edge: IslandEdge): boolean {
  return edge === "left" || edge === "right";
}

export function statusDotColor(status: ServiceStatus): string {
  switch (status) {
    case "RUNNING":
      return "var(--island-emerald)";
    case "STARTING":
    case "STOPPING":
      return "var(--island-amber)";
    case "FAILED":
      return "var(--island-crimson)";
    case "EXITED":
      return "#A78BFA";
    default:
      return "rgba(245, 247, 250, 0.35)";
  }
}

export function groupAccentColor(group: string | null): string {
  if (!group) return "#94A3B8";
  let hash = 0;
  for (let i = 0; i < group.length; i += 1) {
    hash = (hash * 31 + group.charCodeAt(i)) >>> 0;
  }
  return GROUP_ACCENT_PALETTE[hash % GROUP_ACCENT_PALETTE.length];
}

/**
 * Mirrors CodeIsland's urgency ordering so crashed or transitioning services
 * immediately surface to the front of the collapsed pill rotation.
 */
export function islandStatusPriority(status: ServiceStatus): number {
  switch (status) {
    case "FAILED":
      return 5;
    case "STARTING":
      return 4;
    case "STOPPING":
      return 3;
    case "RUNNING":
      return 2;
    case "EXITED":
      return 1;
    default:
      return 0;
  }
}

export function isServiceActive(service: NormalizedService): boolean {
  return service.status === "RUNNING"
    || service.status === "STARTING"
    || service.status === "STOPPING";
}

export function isServiceAttention(service: NormalizedService): boolean {
  return service.status === "FAILED";
}

export function isServiceIslandRelevant(service: NormalizedService): boolean {
  return isServiceActive(service) || isServiceAttention(service);
}

/**
 * Three-stage hover state machine (CodeIsland NotchHoverPhase):
 * collapsed -> prehover (instant tactile widen) -> expanded (after delay).
 */
export function nextHoverPhase(
  current: IslandHoverPhase,
  event: IslandHoverEvent,
): IslandHoverPhase {
  switch (event) {
    case "enter":
      return current === "collapsed" ? "prehover" : current;
    case "leave":
      return current === "prehover" ? "collapsed" : current;
    case "expand_delay":
      return current === "prehover" ? "expanded" : current;
    case "collapse_delay":
      return current === "expanded" ? "collapsed" : current;
    case "click_open":
      return "expanded";
    case "click_close":
    case "drag_start":
      return "collapsed";
    default:
      return current;
  }
}

export function rankIslandRotationServices(
  services: readonly NormalizedService[],
): NormalizedService[] {
  return services
    .filter(isServiceIslandRelevant)
    .sort((left, right) => (
      islandStatusPriority(right.status) - islandStatusPriority(left.status)
      || left.sortOrder - right.sortOrder
      || left.name.localeCompare(right.name)
    ));
}

export function buildCompactDotsModel(
  services: readonly NormalizedService[],
  maxDots = 6,
): CompactDotsModel {
  const ordered = [...services].sort((left, right) => (
    islandStatusPriority(right.status) - islandStatusPriority(left.status)
    || left.sortOrder - right.sortOrder
    || left.name.localeCompare(right.name)
  ));
  const shown = ordered.slice(0, maxDots);
  const dots: CompactStatusDot[] = shown.map((service) => ({
    name: service.name,
    status: service.status,
    filled: service.status !== "STOPPED" && service.status !== "UNKNOWN",
    pulsing: service.status === "STARTING" || service.status === "STOPPING" || service.status === "FAILED",
  }));
  const overflow = Math.max(0, ordered.length - shown.length);
  const running = services.filter((service) => service.status === "RUNNING").length;
  const transitioning = services.filter((service) => service.status === "STARTING" || service.status === "STOPPING").length;
  const failed = services.filter((service) => service.status === "FAILED").length;
  const parts = [`运行 ${running}`];
  if (transitioning > 0) parts.push(`切换中 ${transitioning}`);
  if (failed > 0) parts.push(`异常 ${failed}`);
  parts.push(`共 ${services.length}`);
  return {
    dots,
    overflow,
    summary: parts.join("，"),
  };
}

function compareSectionServices(
  left: NormalizedService,
  right: NormalizedService,
  frozenRank: Map<string, number> | null,
): number {
  if (frozenRank) {
    const leftIndex = frozenRank.get(left.name);
    const rightIndex = frozenRank.get(right.name);
    if (leftIndex !== undefined && rightIndex !== undefined) return leftIndex - rightIndex;
    if (leftIndex !== undefined) return -1;
    if (rightIndex !== undefined) return 1;
  }
  return (
    islandStatusPriority(right.status) - islandStatusPriority(left.status)
    || left.sortOrder - right.sortOrder
    || left.name.localeCompare(right.name)
  );
}

export function buildIslandGroupSections(
  services: readonly NormalizedService[],
  groups: readonly string[],
  options: {
    scope: IslandScope;
    groupFilter?: string | null;
    frozenOrder?: readonly string[] | null;
  },
): IslandGroupSection[] {
  const { scope, groupFilter = null, frozenOrder = null } = options;
  const frozenRank = frozenOrder?.length
    ? new Map(frozenOrder.map((name, index) => [name, index]))
    : null;

  const groupNames = [...new Set([
    ...groups,
    ...services.map((service) => service.group).filter((group): group is string => Boolean(group)),
  ])].sort((left, right) => left.localeCompare(right));

  const descriptors: Array<{ key: string; group: string | null; label: string }> = [
    ...groupNames.map((group) => ({ key: `group:${group}`, group, label: group })),
    { key: "__ungrouped__", group: null, label: "未分组" },
  ];

  const sections: IslandGroupSection[] = [];
  for (const descriptor of descriptors) {
    if (groupFilter !== null && descriptor.key !== groupFilter) continue;

    const allInGroup = services.filter((service) => (service.group ?? null) === descriptor.group);
    const filtered = (scope === "active" ? allInGroup.filter(isServiceIslandRelevant) : allInGroup)
      .slice()
      .sort((left, right) => compareSectionServices(left, right, frozenRank));

    if (!filtered.length) continue;

    const activeCount = allInGroup.filter(isServiceActive).length;
    const failedCount = allInGroup.filter(isServiceAttention).length;
    const transitioningCount = allInGroup.filter(
      (service) => service.status === "STARTING" || service.status === "STOPPING",
    ).length;

    sections.push({
      key: descriptor.key,
      group: descriptor.group,
      label: descriptor.label,
      accent: groupAccentColor(descriptor.group),
      services: filtered,
      activeCount,
      failedCount,
      transitioningCount,
      totalCount: allInGroup.length,
      canStartGroup: allInGroup.some((service) => ["STOPPED", "EXITED", "FAILED"].includes(service.status)),
      canStopGroup: allInGroup.some((service) => service.status === "RUNNING" || service.status === "STARTING"),
      canRestartGroup: allInGroup.some((service) => service.status === "RUNNING" || service.status === "FAILED"),
    });
  }

  // Float groups with failed/active items above purely stopped groups in "all" view.
  if (!frozenRank) {
    sections.sort((left, right) => {
      if (left.failedCount !== right.failedCount) return right.failedCount - left.failedCount;
      if (left.activeCount !== right.activeCount) return right.activeCount - left.activeCount;
      if (left.group === null && right.group !== null) return 1;
      if (left.group !== null && right.group === null) return -1;
      return left.label.localeCompare(right.label);
    });
  }

  return sections;
}

export function diffServiceTransitions(
  previousStatuses: ReadonlyMap<string, ServiceStatus>,
  currentServices: readonly NormalizedService[],
  now = Date.now(),
): IslandLiveEvent[] {
  const events: IslandLiveEvent[] = [];
  for (const service of currentServices) {
    const prev = previousStatuses.get(service.name);
    if (!prev || prev === service.status) continue;

    if (service.status === "FAILED") {
      const exitDetail = service.exitCode !== null ? `退出码 ${service.exitCode}` : "进程异常终止";
      events.push({
        id: `${service.name}:failed:${now}`,
        service: service.name,
        group: service.group,
        kind: "failed",
        summary: "异常退出",
        detail: service.lastError || exitDetail,
        urgent: true,
        timestamp: now,
      });
    } else if (service.status === "RUNNING") {
      events.push({
        id: `${service.name}:ready:${now}`,
        service: service.name,
        group: service.group,
        kind: "ready",
        summary: prev === "STARTING" ? "已就绪" : "运行中",
        detail: service.pid !== null ? `PID ${service.pid}` : (service.group ?? "未分组"),
        urgent: false,
        timestamp: now,
      });
    } else if (service.status === "STARTING") {
      events.push({
        id: `${service.name}:starting:${now}`,
        service: service.name,
        group: service.group,
        kind: "starting",
        summary: "正在启动",
        detail: service.group ?? "未分组",
        urgent: false,
        timestamp: now,
      });
    } else if (service.status === "STOPPING") {
      events.push({
        id: `${service.name}:stopping:${now}`,
        service: service.name,
        group: service.group,
        kind: "stopping",
        summary: "正在停止",
        detail: service.group ?? "未分组",
        urgent: false,
        timestamp: now,
      });
    } else if (
      (service.status === "STOPPED" || service.status === "EXITED")
      && (prev === "RUNNING" || prev === "STARTING" || prev === "STOPPING")
    ) {
      events.push({
        id: `${service.name}:stopped:${now}`,
        service: service.name,
        group: service.group,
        kind: "stopped",
        summary: service.status === "EXITED" ? "已退出" : "已停止",
        detail: service.exitCode !== null ? `退出码 ${service.exitCode}` : (service.group ?? "未分组"),
        urgent: false,
        timestamp: now,
      });
    }
  }
  return events.sort((left, right) => Number(right.urgent) - Number(left.urgent));
}

export function snapViewportRectToEdge(
  viewport: ViewportSize,
  rect: ViewportRect,
): { edge: IslandEdge; offsetRatio: number } {
  const distTop = Math.max(0, rect.y);
  const distBottom = Math.max(0, viewport.height - (rect.y + rect.height));
  const distLeft = Math.max(0, rect.x);
  const distRight = Math.max(0, viewport.width - (rect.x + rect.width));

  let edge: IslandEdge = "top";
  let best = distTop;
  const candidates: Array<[IslandEdge, number]> = [
    ["left", distLeft],
    ["right", distRight],
    ["bottom", distBottom],
  ];
  for (const [candidate, distance] of candidates) {
    if (distance < best) {
      best = distance;
      edge = candidate;
    }
  }

  let offsetRatio = 0.5;
  if (edge === "top" || edge === "bottom") {
    const span = Math.max(0, viewport.width - rect.width);
    if (span > 0) {
      const centerX = rect.x + rect.width / 2;
      if (Math.abs(centerX - viewport.width / 2) <= ISLAND_MAGNETIC_CENTER_PX) {
        offsetRatio = 0.5;
      } else {
        offsetRatio = Math.min(1, Math.max(0, rect.x / span));
      }
    }
  } else {
    const span = Math.max(0, viewport.height - rect.height);
    if (span > 0) {
      const centerY = rect.y + rect.height / 2;
      if (Math.abs(centerY - viewport.height / 2) <= ISLAND_MAGNETIC_CENTER_PX) {
        offsetRatio = 0.5;
      } else {
        offsetRatio = Math.min(1, Math.max(0, rect.y / span));
      }
    }
  }

  return {
    edge,
    offsetRatio: Math.round(offsetRatio * 1000) / 1000,
  };
}

export function computeViewportDockPosition(
  viewport: ViewportSize,
  edge: IslandEdge,
  offsetRatio: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const ratio = Number.isFinite(offsetRatio) ? Math.min(1, Math.max(0, offsetRatio)) : 0.5;
  switch (edge) {
    case "top":
      return {
        x: Math.round(Math.max(0, viewport.width - width) * ratio),
        y: 0,
      };
    case "bottom":
      return {
        x: Math.round(Math.max(0, viewport.width - width) * ratio),
        y: Math.max(0, Math.round(viewport.height - height)),
      };
    case "left":
      return {
        x: 0,
        y: Math.round(Math.max(0, viewport.height - height) * ratio),
      };
    case "right":
      return {
        x: Math.max(0, Math.round(viewport.width - width)),
        y: Math.round(Math.max(0, viewport.height - height) * ratio),
      };
  }
}
