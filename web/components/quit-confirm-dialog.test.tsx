import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { QuitConfirmDialog } from "@/components/quit-confirm-dialog";

describe("QuitConfirmDialog", () => {
  it("lists active services, defaults focus to cancel, and dismisses on Cancel or Escape", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <QuitConfirmDialog
        runningCount={4}
        runningServiceNames={["CLIProxyAPI", "gitlab-orca-forwarder", "worker-a", "worker-b"]}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText(/正在运行的 4 个托管服务/)).toBeTruthy();
    expect(screen.getByText("CLIProxyAPI")).toBeTruthy();
    expect(screen.getByText("gitlab-orca-forwarder")).toBeTruthy();
    expect(screen.getByText("worker-a")).toBeTruthy();
    expect(screen.getByText("+1")).toBeTruthy();

    const cancelButton = screen.getByRole("button", { name: "取消" });
    expect(document.activeElement).toBe(cancelButton);

    fireEvent.click(cancelButton);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("invokes onConfirm once and locks controls while exiting", () => {
    const onConfirm = vi.fn(() => new Promise(() => undefined));
    const onCancel = vi.fn();
    render(
      <QuitConfirmDialog
        runningCount={0}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByText(/程序将完全关闭并从系统托盘移除/)).toBeTruthy();

    const confirmButton = screen.getByRole("button", { name: "确认退出" });
    fireEvent.click(confirmButton);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect((confirmButton as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "取消" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
