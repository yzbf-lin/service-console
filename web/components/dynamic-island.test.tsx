import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    jenkinsEnabled: true,
    services: [
      makeService("api-gateway", { group: "后端服务", sortOrder: 0, status: "RUNNING", pid: 8001 }),
      makeService("auth-worker", { group: "后端服务", sortOrder: 1, status: "STOPPED", pid: null }),
      makeService("web-app", { group: "前端工程", sortOrder: 0, status: "RUNNING", pid: 8002 }),
      makeService("redis", { group: null, sortOrder: 0, status: "RUNNING", pid: 8003 }),
    ],
    groups: ["后端服务", "前端工程"],
    busyServices: new Set<string>(),
    busyGroups: new Set<string>(),
    socketStatus: "ok",
    preferences: { ...DEFAULT_ISLAND_PREFERENCES, hover_delay_ms: 200 },
    onServiceAction: vi.fn(),
    onGroupAction: vi.fn(),
    onMoveService: vi.fn(),
    onCreateGroup: vi.fn().mockResolvedValue(undefined),
    onUpdateService: vi.fn().mockResolvedValue(undefined),
    onUpdatePreferences: vi.fn(),
    onLayoutChange: vi.fn(),
    onStartNativeDrag: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenJenkins: vi.fn(),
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

  it("supports inline group assignment, group creation, and intra-group reordering without collapsing", async () => {
    const { props } = renderIsland();
    fireEvent.click(screen.getByRole("button", { name: /展开灵动岛/ }));

    const shell = screen.getByRole("region", { name: "Service Console 灵动岛" });

    // Open group editor for api-gateway.
    fireEvent.click(screen.getByRole("button", { name: "调整 api-gateway 分组" }));
    const editor = screen.getByRole("group", { name: "为 api-gateway 选择分组" });
    expect(editor).toBeTruthy();

    // Pointer leave should not collapse the Island while group editor is open.
    fireEvent.pointerLeave(shell);
    expect(shell.getAttribute("data-island-phase")).toBe("expanded");

    // Reorder down within 后端服务 (api-gateway index 0 -> 1).
    fireEvent.click(screen.getByRole("button", { name: "将 api-gateway 在组内下移" }));
    expect(props.onMoveService).toHaveBeenCalledWith("api-gateway", "后端服务", 1);

    // Assign directly to another existing group.
    fireEvent.click(screen.getByRole("button", { name: "前端工程" }));
    await waitFor(() => expect(props.onMoveService).toHaveBeenCalledWith("api-gateway", "前端工程", undefined));

    // Re-open editor and create a new group & move into it.
    fireEvent.click(screen.getByRole("button", { name: "调整 web-app 分组" }));
    fireEvent.change(screen.getByLabelText("新建分组名称"), { target: { value: "AI 服务" } });
    fireEvent.click(screen.getByRole("button", { name: "移入" }));
    await waitFor(() => {
      expect(props.onCreateGroup).toHaveBeenCalledWith("AI 服务");
      expect(props.onMoveService).toHaveBeenCalledWith("web-app", "AI 服务");
    });
  });

  it("opens Settings only from the Settings action and toggles Jenkins shortcut conditionally", () => {
    const { props, rerender } = renderIsland({ jenkinsEnabled: true });
    fireEvent.click(screen.getByRole("button", { name: /展开灵动岛/ }));

    // Service names inside the Island are static labels and must not pop open the desktop window.
    expect(screen.queryByRole("button", { name: "api-gateway" })).toBeNull();
    fireEvent.click(screen.getByText("api-gateway"));
    expect(props.onOpenSettings).not.toHaveBeenCalled();

    // Header Settings and Jenkins buttons.
    fireEvent.click(screen.getByRole("button", { name: "打开设置" }));
    expect(props.onOpenSettings).toHaveBeenCalledWith({ view: "general" });

    fireEvent.click(screen.getByRole("button", { name: "打开 Jenkins 工作台" }));
    expect(props.onOpenJenkins).toHaveBeenCalledTimes(1);

    // When Jenkins auxiliary module is disabled, its shortcut disappears from Island.
    rerender(<DynamicIsland {...props} jenkinsEnabled={false} />);
    expect(screen.queryByRole("button", { name: "打开 Jenkins 工作台" })).toBeNull();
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

    fireEvent.click(screen.getByRole("button", { name: "打开设置" }));
    expect(props.onOpenSettings).toHaveBeenCalledWith({ view: "general" });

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

  it("reveals hover edit-command action and opens a quick command pop-up to view, edit, and save", async () => {
    const onUpdateService = vi.fn().mockResolvedValue(undefined);
    const { props } = renderIsland({
      services: [
        makeService("api-gateway", {
          group: "后端服务",
          command: "uv run uvicorn app:main --port 8000",
          cwd: "/workspace/api",
          env: { APP_ENV: "dev" },
          autoStart: true,
          stopTimeout: 12,
          status: "RUNNING",
          pid: 8001,
        }),
        makeService("auth-worker", {
          group: "后端服务",
          command: "python worker.py",
          cwd: "/workspace/worker",
          status: "STOPPED",
          pid: null,
        }),
      ],
      onUpdateService,
    });

    const shell = screen.getByRole("region", { name: "Service Console 灵动岛" });
    fireEvent.click(screen.getByRole("button", { name: /展开灵动岛/ }));

    // Edit command button uses group-hover/row reveal styling so it appears on task hover.
    const editBtn = screen.getByRole("button", { name: "编辑 api-gateway 命令" });
    expect(editBtn.className).toContain("group-hover/row:opacity-100");

    // Clicking opens the quick command pop-up dialog with current command and cwd.
    fireEvent.click(editBtn);
    const dialog = screen.getByRole("dialog", { name: "api-gateway" });
    expect(dialog).toBeTruthy();
    expect(screen.getByText("/workspace/api")).toBeTruthy();

    const textarea = screen.getByLabelText("api-gateway 启动命令") as HTMLTextAreaElement;
    expect(textarea.value).toBe("uv run uvicorn app:main --port 8000");

    // Pointer leaving the Island must NOT collapse while the command pop-up is open.
    fireEvent.pointerLeave(shell);
    expect(shell.getAttribute("data-island-phase")).toBe("expanded");

    // Save is disabled until the command is modified.
    const saveButton = screen.getByRole("button", { name: "保存" }) as HTMLButtonElement;
    const saveRestartButton = screen.getByRole("button", { name: "保存并重启" }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
    expect(saveRestartButton.disabled).toBe(true);

    // Clearing the command shows inline validation error and keeps save disabled.
    fireEvent.change(textarea, { target: { value: "   " } });
    expect(screen.getByRole("alert").textContent).toContain("启动命令不能为空");
    expect(saveButton.disabled).toBe(true);

    // Revert restores the original command.
    fireEvent.click(screen.getByRole("button", { name: "还原命令修改" }));
    expect(textarea.value).toBe("uv run uvicorn app:main --port 8000");

    // Edit and save preserves all other service fields without auto-restarting.
    fireEvent.change(textarea, { target: { value: "  uv run uvicorn app:main --port 9000  " } });
    expect(saveButton.disabled).toBe(false);
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(onUpdateService).toHaveBeenCalledWith("api-gateway", {
        group: "后端服务",
        command: "uv run uvicorn app:main --port 9000",
        cwd: "/workspace/api",
        env: { APP_ENV: "dev" },
        auto_start: true,
        stop_timeout: 12,
      });
    });
    expect(props.onServiceAction).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("supports save-and-restart, error reporting, keyboard shortcuts, and desktop interactive layout focus", async () => {
    const onLayoutChange = vi.fn();
    const onUpdateService = vi.fn()
      .mockRejectedValueOnce(new Error("保存配置失败"))
      .mockResolvedValue(undefined);
    const { props } = renderIsland({
      surface: "window",
      desktopSupported: true,
      active: true,
      onLayoutChange,
      onUpdateService,
    });

    fireEvent.click(screen.getByRole("button", { name: /展开灵动岛/ }));
    onLayoutChange.mockClear();

    // Opening command pop-up requests interactive desktop window focus.
    fireEvent.click(screen.getByRole("button", { name: "编辑 api-gateway 命令" }));
    expect(onLayoutChange).toHaveBeenCalledWith(true, 488, 564, true);

    const textarea = screen.getByLabelText("api-gateway 启动命令") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "node api-gateway.js --debug" } });

    // Failed save keeps pop-up open and displays error message.
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("保存配置失败"));
    expect(screen.getByRole("dialog")).toBeTruthy();

    // Save and restart persists updated command then triggers restart and restores non-interactive layout.
    onLayoutChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "保存并重启" }));
    await waitFor(() => {
      expect(onUpdateService).toHaveBeenLastCalledWith("api-gateway", expect.objectContaining({
        command: "node api-gateway.js --debug",
      }));
      expect(props.onServiceAction).toHaveBeenCalledWith("api-gateway", "restart");
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onLayoutChange).toHaveBeenCalledWith(true, 488, 564);

    // Escape closes only the command pop-up without collapsing the expanded Island.
    fireEvent.click(screen.getByRole("button", { name: "编辑 web-app 命令" }));
    expect(screen.getByRole("dialog", { name: "web-app" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("region", { name: "Service Console 灵动岛" }).getAttribute("data-island-phase")).toBe("expanded");

    // Stopped service shows Save without Save-and-Restart, supports copy, and closes on backdrop click.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    fireEvent.click(screen.getByRole("tab", { name: /全部 4/ }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 auth-worker 命令" }));
    expect(screen.getByRole("dialog", { name: "auth-worker" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "保存并重启" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "复制 auth-worker 命令" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("node auth-worker.js"));

    const backdrop = document.querySelector("[data-island-command-backdrop='auth-worker']") as HTMLElement;
    expect(backdrop).toBeTruthy();
    fireEvent.click(backdrop);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
