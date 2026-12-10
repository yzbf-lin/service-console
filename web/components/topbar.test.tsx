import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Topbar } from "@/components/topbar";

vi.mock("next/image", () => ({ default: () => <span data-testid="product-logo" /> }));

describe("Topbar", () => {
  it("shows service refresh on services view and omits refresh on general settings", () => {
    const { rerender } = render(
      <Topbar
        activeView="services"
        apiStatus="ok"
        socketStatus="ok"
        resolvedTheme="dark"
        refreshing={false}
        runningCount={1}
        serviceCount={2}
        selectedServiceName="api"
        onRefresh={vi.fn()}
        onToggleTheme={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "添加服务" })).toBeNull();
    expect(screen.getByRole("button", { name: "刷新服务列表" })).toBeTruthy();

    rerender(
      <Topbar
        activeView="general"
        apiStatus="ok"
        socketStatus="ok"
        resolvedTheme="dark"
        refreshing={false}
        runningCount={1}
        serviceCount={2}
        selectedServiceName="api"
        onRefresh={vi.fn()}
        onToggleTheme={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /刷新/ })).toBeNull();
  });

  it("shows restore-island action in desktop mode only when Island is hidden, and preview toggle in browser mode", () => {
    const onToggleIsland = vi.fn();
    const { rerender } = render(
      <Topbar
        activeView="general"
        apiStatus="ok"
        socketStatus="ok"
        resolvedTheme="dark"
        refreshing={false}
        runningCount={1}
        serviceCount={2}
        selectedServiceName={null}
        islandActive
        islandDesktopSupported
        onRefresh={vi.fn()}
        onToggleTheme={vi.fn()}
        onToggleIsland={onToggleIsland}
      />,
    );

    // Desktop mode with active Island does not show a redundant toggle button.
    expect(screen.queryByRole("button", { name: /灵动岛/ })).toBeNull();

    // Desktop mode when Island was hidden shows a restore button.
    rerender(
      <Topbar
        activeView="general"
        apiStatus="ok"
        socketStatus="ok"
        resolvedTheme="dark"
        refreshing={false}
        runningCount={1}
        serviceCount={2}
        selectedServiceName={null}
        islandActive={false}
        islandDesktopSupported
        onRefresh={vi.fn()}
        onToggleTheme={vi.fn()}
        onToggleIsland={onToggleIsland}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "显示灵动岛" }));
    expect(onToggleIsland).toHaveBeenCalledOnce();

    // Browser mode exposes Island overlay preview toggle.
    rerender(
      <Topbar
        activeView="general"
        apiStatus="ok"
        socketStatus="ok"
        resolvedTheme="dark"
        refreshing={false}
        runningCount={1}
        serviceCount={2}
        selectedServiceName={null}
        islandActive={false}
        islandDesktopSupported={false}
        onRefresh={vi.fn()}
        onToggleTheme={vi.fn()}
        onToggleIsland={onToggleIsland}
      />,
    );
    expect(screen.getByRole("button", { name: "显示灵动岛预览" })).toBeTruthy();
  });
});
