import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DynamicIsland, type DynamicIslandProps } from "@/components/dynamic-island";
import { DEFAULT_ISLAND_PREFERENCES, ISLAND_COLLAPSE_GRACE_MS } from "@/lib/island-logic";
import type { NormalizedService } from "@/lib/types";

function makeService(
  name: string,
  overrides: Partial<NormalizedService> = {},
): NormalizedService {
  return {
    name,
    group: null,
    sortOrder: 0,
    command: `node ${name}.js`,
    cwd: "/workspace",
    env: {},
    autoStart: false,
    stopTimeout: 5,
    status: "RUNNING",
    pid: 1001,
    uptimeSeconds: 120,
    startedAt: null,
    stoppedAt: null,
    cpuPercent: 1.5,
    memoryBytes: 64 * 1024 * 1024,
    memoryPercent: null,
    exitCode: null,
    restartCount: 0,
    lastError: null,
    raw: {},
    ...overrides,
  };
}

function renderIsland(overrides: Partial<DynamicIslandProps> = {}) {
  const props: DynamicIslandProps = {
    surface: "overlay",
    desktopSupported: false,
    services: [
      makeService("api-gateway", { group: "后端服务", status: "RUNNING", pid: 8001 }),
      makeService("auth-worker", { group: "后端服务", status: "STOPPED", pid: null }),
      makeService("web-app", { group: "前端工程", status: "RUNNING", pid: 8002 }),
      makeService("redis", { group: null, status: "RUNNING", pid: 8003 }),
    ],
    groups: ["后端服务", "前端工程"],
    busyServices: new Set<string>(),
    busyGroups: new Set<string>(),
    socketStatus: "ok",
    preferences: { ...DEFAULT_ISLAND_PREFERENCES, hover_delay_ms: 200 },
    onServiceAction: vi.fn(),
    onGroupAction: vi.fn(),
    onUpdatePreferences: vi.fn(),
    onLayoutChange: vi.fn(),
    onStartNativeDrag: vi.fn(),
    onOpenMain: vi.fn(),
    onExitIsland: vi.fn(),
    ...overrides,
  };
  const view = render(<DynamicIsland {...props} />);
  return { ...view, props };
}

describe("DynamicIsland", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses three-stage hover to acknowledge first, then expand grouped active services", () => {
    vi.useFakeTimers();
    renderIsland();

    const shell = screen.getByRole("region", { name: "Service Console 灵动岛" });
    expect(shell.getAttribute("data-island-phase")).toBe("collapsed");

    // Pointer enters -> immediate prehover acknowledgement (not expanded yet).
    fireEvent.pointerEnter(shell);
    expect(shell.getAttribute("data-island-phase")).toBe("prehover");
    expect(screen.queryByRole("tab", { name: /活跃/ })).toBeNull();

    // Quick leave before delay expires -> reverses to collapsed cleanly.
    fireEvent.pointerLeave(shell);
    expect(shell.getAttribute("data-island-phase")).toBe("collapsed");

    // Hover and hold past hover_delay_ms -> expands grouped active services.
    fireEvent.pointerEnter(shell);
    act(() => {
      vi.advanceTimersByTime(210);
    });
    expect(shell.getAttribute("data-island-phase")).toBe("expanded");

    expect(screen.getByRole("region", { name: "分组 后端服务" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "分组 前端工程" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "分组 未分组" })).toBeTruthy();
    // Stopped service is hidden in default Active tab.
    expect(screen.queryByText("auth-worker")).toBeNull();
    expect(screen.getByText("api-gateway")).toBeTruthy();
    expect(screen.getByText("web-app")).toBeTruthy();
  });

  it("supports quick restart, stop, start, group restart, and switching Active/All tabs", () => {
    const { props } = renderIsland();

    // Click collapsed pill expands immediately.
    fireEvent.click(screen.getByRole("button", { name: /展开灵动岛/ }));

    // Quick restart & stop on an active service.
    fireEvent.click(screen.getByRole("button", { name: "重启 api-gateway" }));
    expect(props.onServiceAction).toHaveBeenCalledWith("api-gateway", "restart");

    fireEvent.click(screen.getByRole("button", { name: "停止 web-app" }));
    expect(props.onServiceAction).toHaveBeenCalledWith("web-app", "stop");

    // Group quick restart passes activeOnly: true in Active scope.
    fireEvent.click(screen.getByRole("button", { name: "重启分组 后端服务" }));
    expect(props.onGroupAction).toHaveBeenCalledWith("后端服务", "restart", { activeOnly: true });

    // Switch to All tab to start a stopped service.
    fireEvent.click(screen.getByRole("tab", { name: /全部 4/ }));
    expect(screen.getByText("auth-worker")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "启动 auth-worker" }));
    expect(props.onServiceAction).toHaveBeenCalledWith("auth-worker", "start");
  });

  it("tracks failure transitions while collapsed with an auto-peek quick restart bar", () => {
    const initialServices = [
      makeService("api-gateway", { group: "后端服务", status: "RUNNING" }),
    ];
    const { rerender, props } = renderIsland({ services: initialServices });

    // Service crashes while island is collapsed.
    rerender(
      <DynamicIsland
        {...props}
        services={[
          makeService("api-gateway", {
            group: "后端服务",
            status: "FAILED",
            exitCode: 137,
            lastError: "进程崩溃",
          }),
        ]}
      />,
    );

    expect(screen.getByText("异常退出：进程崩溃")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "快速重启" }));
    expect(props.onServiceAction).toHaveBeenCalledWith("api-gateway", "restart");
  });

  it("cycles edge docking preference and renders vertical capsule on left/right edges", () => {
    const { props, rerender } = renderIsland();
    fireEvent.click(screen.getByRole("button", { name: /展开灵动岛/ }));

    fireEvent.click(screen.getByRole("button", { name: /切换吸附位置/ }));
    expect(props.onUpdatePreferences).toHaveBeenCalledWith({ edge: "right", offset_ratio: 0.5 });

    // Rerender collapsed on right edge -> vertical edge capsule.
    rerender(
      <DynamicIsland
        {...props}
        preferences={{ ...props.preferences, edge: "right" }}
      />,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    const shell = screen.getByRole("region", { name: "Service Console 灵动岛" });
    expect(shell.getAttribute("data-island-edge")).toBe("right");
    expect(shell.getAttribute("data-island-phase")).toBe("collapsed");
  });

  it("keeps the island open when pinned even after pointer leaves", () => {
    vi.useFakeTimers();
    renderIsland();

    const shell = screen.getByRole("region", { name: "Service Console 灵动岛" });
    fireEvent.click(screen.getByRole("button", { name: /展开灵动岛/ }));
    fireEvent.click(screen.getByRole("button", { name: "固定展开灵动岛" }));
    expect(shell.getAttribute("data-island-pinned")).toBe("true");

    fireEvent.pointerLeave(shell);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(shell.getAttribute("data-island-phase")).toBe("expanded");
  });

  it("requires confirmation before closing Service Console from desktop Dynamic Island mode", () => {
    const onQuitApp = vi.fn(() => Promise.resolve(true));
    const { props } = renderIsland({
      surface: "window",
      desktopSupported: true,
      onQuitApp,
    });

    fireEvent.click(screen.getByRole("button", { name: /展开灵动岛/ }));

    fireEvent.click(screen.getByRole("button", { name: "返回主控制台" }));
    expect(props.onOpenMain).toHaveBeenCalledWith(null);

    // First click reveals inline confirmation rather than exiting immediately.
    const quitButton = screen.getByRole("button", { name: "关闭 Service Console" });
    fireEvent.click(quitButton);
    expect(onQuitApp).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "确认退出 Service Console" })).toBeTruthy();

    // Cancel dismisses confirmation cleanly without quitting.
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onQuitApp).not.toHaveBeenCalled();

    // Re-open and confirm invokes onQuitApp once.
    fireEvent.click(quitButton);
    const confirmButton = screen.getByRole("button", { name: "确认退出" });
    fireEvent.click(confirmButton);
    expect(onQuitApp).toHaveBeenCalledTimes(1);
    expect((quitButton as HTMLButtonElement).disabled).toBe(true);
  });

  it("re-expands native window layout cleanly after toggling quit confirmation twice and re-hovering", () => {
    vi.useFakeTimers();
    const onLayoutChange = vi.fn();
    const onQuitApp = vi.fn(() => Promise.resolve(true));
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 324 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 52 });

    try {
      const { rerender, props } = renderIsland({
        surface: "window",
        desktopSupported: true,
        active: true,
        onLayoutChange,
        onQuitApp,
      });

      const shell = screen.getByRole("region", { name: "Service Console 灵动岛" });

      // Hover -> expands and requests 488x564 native window.
      fireEvent.pointerEnter(shell);
      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(shell.getAttribute("data-island-phase")).toBe("expanded");
      expect(onLayoutChange).toHaveBeenCalledWith(true, 488, 564);

      // Simulate native window reaching expanded size.
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 488 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 564 });
      fireEvent(window, new Event("resize"));

      // Click Power -> opens confirmation; click Power again -> closes confirmation without quitting.
      const quitButton = screen.getByRole("button", { name: "关闭 Service Console" });
      fireEvent.click(quitButton);
      expect(screen.getByRole("alertdialog", { name: "确认退出 Service Console" })).toBeTruthy();
      fireEvent.click(quitButton);
      expect(onQuitApp).not.toHaveBeenCalled();

      // Leave island -> collapses cleanly and tightens OS window.
      fireEvent.pointerLeave(shell);
      act(() => {
        vi.advanceTimersByTime(ISLAND_COLLAPSE_GRACE_MS + 20);
      });
      expect(shell.getAttribute("data-island-phase")).toBe("collapsed");
      act(() => {
        vi.advanceTimersByTime(360);
      });
      expect(onLayoutChange).toHaveBeenCalledWith(false, 324, 52);

      // Simulate OS window shrinking back to 324x52 and rapid hover re-expansion.
      onLayoutChange.mockClear();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 324 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 52 });
      fireEvent(window, new Event("resize"));

      fireEvent.pointerEnter(shell);
      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(shell.getAttribute("data-island-phase")).toBe("expanded");
      expect(onLayoutChange).toHaveBeenCalledWith(true, 488, 564);

      // Even if a hide/re-show cycle happens while expanded, layout resets and re-expands cleanly.
      onLayoutChange.mockClear();
      rerender(<DynamicIsland {...props} active={false} />);
      act(() => {
        vi.advanceTimersByTime(20);
      });
      rerender(<DynamicIsland {...props} active />);
      fireEvent.pointerEnter(shell);
      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(shell.getAttribute("data-island-phase")).toBe("expanded");
      expect(onLayoutChange).toHaveBeenCalledWith(true, 488, 564);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    }
  });
});
