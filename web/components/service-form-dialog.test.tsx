import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ServiceFormDialog, type ServiceFormMode } from "@/components/service-form-dialog";
import type {
  NormalizedService,
  ServiceCreateInput,
  ServiceUpdateInput,
} from "@/lib/types";

function serviceFixture(): NormalizedService {
  return {
    name: "backend",
    group: null,
    sortOrder: 0,
    command: "uv run backend/run.py",
    cwd: "/workspace",
    env: {},
    autoStart: false,
    stopTimeout: 10,
    status: "STOPPED",
    pid: null,
    uptimeSeconds: null,
    startedAt: null,
    stoppedAt: null,
    cpuPercent: 0,
    memoryBytes: 0,
    memoryPercent: null,
    exitCode: null,
    restartCount: 0,
    lastError: null,
    raw: {},
  };
}

function renderDialog({
  mode = "create",
  sourceService = null,
  onSubmit,
}: {
  mode?: ServiceFormMode;
  sourceService?: NormalizedService | null;
  onSubmit?: (value: ServiceCreateInput | ServiceUpdateInput) => Promise<void>;
} = {}) {
  const submit = vi.fn(onSubmit ?? (async () => undefined));
  render(
    <ServiceFormDialog
      open
      mode={mode}
      sourceService={sourceService}
      existingNames={["backend"]}
      groups={["后端"]}
      submitting={false}
      onOpenChange={vi.fn()}
      onSubmit={submit}
    />,
  );
  return { onSubmit: submit };
}

describe("ServiceFormDialog", () => {
  it("accepts a Windows working directory containing spaces without exposing process import", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderDialog();

    expect(screen.queryByRole("tab", { name: "运行中进程" })).toBeNull();

    await user.type(screen.getByLabelText(/服务名称/), "clash");
    await user.type(
      screen.getByLabelText(/启动命令/),
      "D:\\Programs\\Clash for Windows\\Clash for Windows.exe",
    );
    await user.type(
      screen.getByLabelText(/工作目录/),
      "D:\\Programs\\Clash for Windows",
    );
    await user.click(screen.getByRole("button", { name: "添加服务" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      name: "clash",
      group: null,
      command: "D:\\Programs\\Clash for Windows\\Clash for Windows.exe",
      cwd: "D:\\Programs\\Clash for Windows",
    })));
  });

  it("saves the selected service group", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderDialog();

    await user.type(screen.getByLabelText(/服务名称/), "api");
    await user.type(screen.getByLabelText(/启动命令/), "cargo run");
    await user.type(screen.getByLabelText(/工作目录/), "/workspace");
    await user.click(screen.getByRole("combobox", { name: "所属分组" }));
    await user.click(await screen.findByRole("option", { name: "后端" }));
    await user.click(screen.getByRole("button", { name: "添加服务" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      name: "api",
      group: "后端",
    })));
  });

  it("prefills copy mode with a unique name and disabled auto_start", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderDialog({ mode: "copy", sourceService: { ...serviceFixture(), autoStart: true } });

    expect((screen.getByLabelText(/服务名称/) as HTMLInputElement).value).toBe("backend-copy");
    await user.click(screen.getByRole("button", { name: "创建副本" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      name: "backend-copy",
      auto_start: false,
    })));
  });
});
