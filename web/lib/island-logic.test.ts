import { describe, expect, it } from "vitest";

import {
  buildCompactDotsModel,
  buildIslandGroupSections,
  computeViewportDockPosition,
  diffServiceTransitions,
  islandStatusPriority,
  nextHoverPhase,
  rankIslandRotationServices,
  snapViewportRectToEdge,
} from "@/lib/island-logic";
import type { NormalizedService, ServiceStatus } from "@/lib/types";

function serviceFixture(
  name: string,
  overrides: Partial<NormalizedService> = {},
): NormalizedService {
  return {
    name,
    group: null,
    sortOrder: 0,
    command: `run-${name}`,
    cwd: "/workspace",
    env: {},
    autoStart: false,
    stopTimeout: 5,
    status: "STOPPED",
    pid: null,
    uptimeSeconds: null,
    startedAt: null,
    stoppedAt: null,
    cpuPercent: null,
    memoryBytes: null,
    memoryPercent: null,
    exitCode: null,
    restartCount: 0,
    lastError: null,
    raw: {},
    ...overrides,
  };
}

describe("island-logic", () => {
  it("ranks failed and transitioning services ahead of steady running services", () => {
    const services = [
      serviceFixture("web", { status: "RUNNING", group: "前端" }),
      serviceFixture("stopped", { status: "STOPPED", group: "后端" }),
      serviceFixture("worker", { status: "STARTING", group: "后端" }),
      serviceFixture("billing", { status: "FAILED", group: "后端" }),
    ];

    expect(islandStatusPriority("FAILED")).toBeGreaterThan(islandStatusPriority("STARTING"));
    expect(islandStatusPriority("STARTING")).toBeGreaterThan(islandStatusPriority("RUNNING"));
    expect(rankIslandRotationServices(services).map((service) => service.name)).toEqual([
      "billing",
      "worker",
      "web",
    ]);
  });

  it("executes the three-stage hover state machine like CodeIsland", () => {
    expect(nextHoverPhase("collapsed", "enter")).toBe("prehover");
    // Quick mouse pass-through reverses cleanly without expanding.
    expect(nextHoverPhase("prehover", "leave")).toBe("collapsed");
    expect(nextHoverPhase("prehover", "expand_delay")).toBe("expanded");
    expect(nextHoverPhase("expanded", "collapse_delay")).toBe("collapsed");
    expect(nextHoverPhase("expanded", "drag_start")).toBe("collapsed");
    expect(nextHoverPhase("collapsed", "click_open")).toBe("expanded");
  });

  it("groups active services by service group and respects frozen hover order", () => {
    const services = [
      serviceFixture("api", { group: "后端服务", status: "RUNNING", sortOrder: 0 }),
      serviceFixture("cron", { group: "后端服务", status: "STOPPED", sortOrder: 1 }),
      serviceFixture("auth", { group: "后端服务", status: "FAILED", sortOrder: 2 }),
      serviceFixture("vite", { group: "前端工程", status: "RUNNING", sortOrder: 0 }),
      serviceFixture("redis", { group: null, status: "STARTING", sortOrder: 0 }),
    ];

    const activeSections = buildIslandGroupSections(services, ["后端服务", "前端工程", "空分组"], {
      scope: "active",
    });
    expect(activeSections.map((section) => section.label)).toEqual([
      "后端服务",
      "前端工程",
      "未分组",
    ]);
    expect(activeSections[0].services.map((service) => service.name)).toEqual(["auth", "api"]);
    expect(activeSections[0].activeCount).toBe(1);
    expect(activeSections[0].failedCount).toBe(1);
    expect(activeSections[0].totalCount).toBe(3);

    // Frozen order keeps rows stationary while hovering even if statuses reorder.
    const frozenSections = buildIslandGroupSections(services, ["后端服务"], {
      scope: "active",
      groupFilter: "group:后端服务",
      frozenOrder: ["api", "auth"],
    });
    expect(frozenSections).toHaveLength(1);
    expect(frozenSections[0].services.map((service) => service.name)).toEqual(["api", "auth"]);
  });

  it("diffs status transitions for live follow-up notifications", () => {
    const previous = new Map<string, ServiceStatus>([
      ["api", "STARTING"],
      ["worker", "RUNNING"],
      ["idle", "STOPPED"],
    ]);
    const current = [
      serviceFixture("api", { status: "RUNNING", pid: 4321, group: "后端" }),
      serviceFixture("worker", { status: "FAILED", exitCode: 1, lastError: "OOM", group: "任务" }),
      serviceFixture("idle", { status: "STOPPED" }),
    ];

    const events = diffServiceTransitions(previous, current, 1_000);
    expect(events).toHaveLength(2);
    // Urgent failure floats first.
    expect(events[0].service).toBe("worker");
    expect(events[0].kind).toBe("failed");
    expect(events[0].urgent).toBe(true);
    expect(events[0].detail).toBe("OOM");

    expect(events[1].service).toBe("api");
    expect(events[1].kind).toBe("ready");
    expect(events[1].detail).toBe("PID 4321");
  });

  it("builds compact dots with overflow count and Chinese status summary", () => {
    const services = Array.from({ length: 8 }, (_, index) => (
      serviceFixture(`svc-${index}`, {
        status: index === 0 ? "FAILED" : index < 3 ? "RUNNING" : "STOPPED",
      })
    ));
    const model = buildCompactDotsModel(services, 6);
    expect(model.dots).toHaveLength(6);
    expect(model.overflow).toBe(2);
    expect(model.dots[0].status).toBe("FAILED");
    expect(model.dots[0].pulsing).toBe(true);
    expect(model.summary).toContain("运行 2");
    expect(model.summary).toContain("异常 1");
    expect(model.summary).toContain("共 8");
  });

  it("magnetically snaps viewport rects to nearest edge and center", () => {
    const viewport = { width: 1280, height: 800 };

    // Near top-center -> locks to 0.5 notch center.
    expect(
      snapViewportRectToEdge(viewport, { x: 520, y: 12, width: 286, height: 36 }),
    ).toEqual({ edge: "top", offsetRatio: 0.5 });

    // Near left border -> snaps left.
    const leftSnap = snapViewportRectToEdge(viewport, { x: 18, y: 260, width: 44, height: 152 });
    expect(leftSnap.edge).toBe("left");

    // Near right border -> snaps right.
    const rightSnap = snapViewportRectToEdge(viewport, { x: 1210, y: 310, width: 44, height: 152 });
    expect(rightSnap.edge).toBe("right");
    expect(rightSnap.offsetRatio).toBe(0.5);

    // Dock coordinates stay flush to each edge.
    expect(computeViewportDockPosition(viewport, "top", 0.5, 286, 36)).toEqual({ x: 497, y: 0 });
    expect(computeViewportDockPosition(viewport, "right", 0.5, 44, 152)).toEqual({ x: 1236, y: 324 });
    expect(computeViewportDockPosition(viewport, "bottom", 0.5, 286, 36)).toEqual({ x: 497, y: 764 });
  });
});
