import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { JenkinsSettingsView } from "@/components/jenkins-settings-view";
import type { ServiceConsoleApiClient } from "@/lib/api-client";
import type { JenkinsInstance } from "@/lib/types";

function instanceFixture(overrides: Partial<JenkinsInstance> = {}): JenkinsInstance {
  return {
    id: "prod-ci",
    name: "生产 CI",
    baseUrl: "https://jenkins.example.com",
    username: "devops",
    caBundle: "",
    enabled: true,
    requestTimeout: 15,
    tokenPresent: true,
    credentialError: null,
    ...overrides,
  };
}

describe("JenkinsSettingsView", () => {
  it("toggles the auxiliary Jenkins capability and opens the standalone workbench", async () => {
    const listJenkinsInstances = vi.fn().mockResolvedValue([instanceFixture()]);
    const testJenkinsInstance = vi.fn().mockResolvedValue({ ok: true, version: "2.452", url: "https://jenkins.example.com" });
    const onToggleJenkinsEnabled = vi.fn();
    const onOpenJenkinsWorkbench = vi.fn();
    const onSuccess = vi.fn();
    const api = {
      listJenkinsInstances,
      testJenkinsInstance,
    } as unknown as ServiceConsoleApiClient;

    const { rerender } = render(
      <JenkinsSettingsView
        api={api}
        jenkinsEnabled
        desktopSupported
        refreshSignal={0}
        onToggleJenkinsEnabled={onToggleJenkinsEnabled}
        onOpenJenkinsWorkbench={onOpenJenkinsWorkbench}
        onError={vi.fn()}
        onSuccess={onSuccess}
      />,
    );

    await waitFor(() => expect(screen.getByText("生产 CI")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: "打开 Jenkins 工作台" })[0]);
    expect(onOpenJenkinsWorkbench).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));
    await waitFor(() => expect(testJenkinsInstance).toHaveBeenCalledWith("prod-ci"));
    expect(onSuccess).toHaveBeenCalledWith("Jenkins 连接成功", "生产 CI（Jenkins 2.452）");

    fireEvent.click(screen.getByRole("switch", { name: "启用 Jenkins 附属能力" }));
    expect(onToggleJenkinsEnabled).toHaveBeenCalledWith(false);

    rerender(
      <JenkinsSettingsView
        api={api}
        jenkinsEnabled={false}
        desktopSupported
        refreshSignal={0}
        onToggleJenkinsEnabled={onToggleJenkinsEnabled}
        onOpenJenkinsWorkbench={onOpenJenkinsWorkbench}
        onError={vi.fn()}
        onSuccess={onSuccess}
      />,
    );
    expect(screen.getByText("Jenkins 附属能力当前处于关闭状态")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "打开 Jenkins 工作台" })).toBeNull();
  });
});
