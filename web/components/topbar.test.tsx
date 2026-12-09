import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Topbar } from "@/components/topbar";

vi.mock("next/image", () => ({ default: () => <span data-testid="product-logo" /> }));

describe("Topbar", () => {
  it("keeps service-specific Add service actions out of the public toolbar", () => {
    render(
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
  });

  it("exposes a Dynamic Island mode toggle button when wired", () => {
    const onToggleIsland = vi.fn();
    render(
      <Topbar
        activeView="services"
        apiStatus="ok"
        socketStatus="ok"
        resolvedTheme="dark"
        refreshing={false}
        runningCount={1}
        serviceCount={2}
        selectedServiceName="api"
        islandActive={false}
        onRefresh={vi.fn()}
        onToggleTheme={vi.fn()}
        onToggleIsland={onToggleIsland}
      />,
    );

    const button = screen.getByRole("button", { name: "切换到灵动岛模式" });
    fireEvent.click(button);
    expect(onToggleIsland).toHaveBeenCalledOnce();
  });
});
