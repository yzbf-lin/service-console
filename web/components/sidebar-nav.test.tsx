import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SidebarNav } from "@/components/sidebar-nav";

describe("SidebarNav settings information architecture", () => {
  it("groups core settings, Jenkins auxiliary module, and diagnostics without ports", () => {
    const { container } = render(
      <SidebarNav activeView="general" jenkinsEnabled onViewChange={vi.fn()} />,
    );
    const navigation = screen.getByRole("navigation", { name: "设置分区" });
    const primary = container.querySelector<HTMLElement>('[data-nav-section="primary"]');
    const auxiliary = container.querySelector<HTMLElement>('[data-nav-section="auxiliary"]');
    const secondary = container.querySelector<HTMLElement>('[data-nav-section="secondary"]');

    expect(primary).not.toBeNull();
    expect(auxiliary).not.toBeNull();
    expect(secondary).not.toBeNull();
    expect(primary?.parentElement).toBe(navigation);
    expect(auxiliary?.parentElement).toBe(navigation);
    expect(secondary?.parentElement).toBe(navigation);

    expect(within(primary as HTMLElement).getByRole("button", { name: /^常规与灵动岛/ }).getAttribute("aria-current")).toBe("page");
    expect(within(primary as HTMLElement).getByRole("button", { name: /^服务与日志/ })).toBeTruthy();
    expect(within(auxiliary as HTMLElement).getByRole("button", { name: /^Jenkins，已启用/ })).toBeTruthy();
    expect(within(secondary as HTMLElement).getByRole("button", { name: /^应用日志/ })).toBeTruthy();

    // Ports & processes navigation entry is permanently removed.
    expect(screen.queryByRole("button", { name: /端口/ })).toBeNull();
  });

  it("dispatches navigation changes across settings sections", () => {
    const onViewChange = vi.fn();
    render(<SidebarNav activeView="general" onViewChange={onViewChange} />);

    fireEvent.click(screen.getByRole("button", { name: /^服务与日志/ }));
    expect(onViewChange).toHaveBeenCalledWith("services");

    fireEvent.click(screen.getByRole("button", { name: /^Jenkins/ }));
    expect(onViewChange).toHaveBeenCalledWith("jenkins");

    fireEvent.click(screen.getByRole("button", { name: /^应用日志/ }));
    expect(onViewChange).toHaveBeenCalledWith("logs");
  });

  it("marks General settings when an update is available and reflects disabled Jenkins status", () => {
    const { container } = render(
      <SidebarNav activeView="services" updateAvailable jenkinsEnabled={false} onViewChange={vi.fn()} />,
    );

    expect(container.querySelector("[data-update-indicator]")).not.toBeNull();
    expect(screen.getByRole("button", { name: /常规与灵动岛，有可用更新/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Jenkins，已关闭/ })).toBeTruthy();
    expect(container.querySelector('[data-auxiliary-status="disabled"]')).not.toBeNull();
  });
});
