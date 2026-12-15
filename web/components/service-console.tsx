"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MotionConfig } from "motion/react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppLogsView } from "@/components/app-logs-view";
import { DynamicIsland } from "@/components/dynamic-island";
import { JenkinsSettingsView } from "@/components/jenkins-settings-view";
import { ServiceControlView } from "@/components/service-control-view";
import { ServiceFormDialog } from "@/components/service-form-dialog";
import { SettingsView } from "@/components/settings-view";
import { SidebarNav } from "@/components/sidebar-nav";
import { ToastProvider } from "@/components/toast-provider";
import { Topbar } from "@/components/topbar";
import { WorkspaceTransition } from "@/components/workspace-transition";
import { useAppUpdate } from "@/hooks/use-app-update";
import { useHashView } from "@/hooks/use-hash-view";
import { useIsland } from "@/hooks/use-island";
import { useMcpIntegration } from "@/hooks/use-mcp-integration";
import { useServices } from "@/hooks/use-services";
import { useTheme } from "@/hooks/use-theme";
import { createApiClient } from "@/lib/api-client";
import type {
  NormalizedService,
  ServiceAction,
  ServiceCreateInput,
  ServiceGroupAction,
  ServiceUpdateInput,
  ViewId,
} from "@/lib/types";
import { useConsoleUiStore } from "@/stores/console-ui-store";
import { useNotify } from "@/stores/toast-store";

function ServiceConsoleContent() {
  const notify = useNotify();
  const { activeView, setActiveView } = useHashView();
  const [token] = useState(() => (
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("token") || ""
  ));
  const pendingServiceFocusRef = useRef<string | null>(null);

  const refreshing = useConsoleUiStore((state) => state.refreshing);
  const jenkinsRefreshSignal = useConsoleUiStore((state) => state.jenkinsRefreshSignal);
  const logRefreshSignal = useConsoleUiStore((state) => state.logRefreshSignal);
  const setRefreshing = useConsoleUiStore((state) => state.setRefreshing);
  const bumpRefreshSignal = useConsoleUiStore((state) => state.bumpRefreshSignal);

  const formOpen = useConsoleUiStore((state) => state.formOpen);
  const formMode = useConsoleUiStore((state) => state.formMode);
  const formSource = useConsoleUiStore((state) => state.formSource);
  const formSubmitting = useConsoleUiStore((state) => state.formSubmitting);
  const openFormState = useConsoleUiStore((state) => state.openForm);
  const closeForm = useConsoleUiStore((state) => state.closeForm);
  const setFormSubmitting = useConsoleUiStore((state) => state.setFormSubmitting);

  const deleteTarget = useConsoleUiStore((state) => state.deleteTarget);
  const setDeleteTarget = useConsoleUiStore((state) => state.setDeleteTarget);
  const groupDialogOpen = useConsoleUiStore((state) => state.groupDialogOpen);
  const groupName = useConsoleUiStore((state) => state.groupName);
  const groupError = useConsoleUiStore((state) => state.groupError);
  const groupSubmitting = useConsoleUiStore((state) => state.groupSubmitting);
  const openGroupDialog = useConsoleUiStore((state) => state.openGroupDialog);
  const closeGroupDialog = useConsoleUiStore((state) => state.closeGroupDialog);
  const setGroupName = useConsoleUiStore((state) => state.setGroupName);
  const setGroupError = useConsoleUiStore((state) => state.setGroupError);
  const setGroupSubmitting = useConsoleUiStore((state) => state.setGroupSubmitting);
  const deleteGroupTarget = useConsoleUiStore((state) => state.deleteGroupTarget);
  const setDeleteGroupTarget = useConsoleUiStore((state) => state.setDeleteGroupTarget);

  const notifiedUpdateVersionsRef = useRef(new Set<string>());
  const diagnosticApi = useMemo(() => createApiClient({ token }), [token]);

  const showError = useCallback((title: string, message: string) => {
    notify(title, message, "error");
    void diagnosticApi.reportClientError("ui.error", `${title}：${message}`);
  }, [diagnosticApi, notify]);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      void diagnosticApi.reportClientError("ui.unhandled_error", event.error instanceof Error ? `${event.error.message}\n${event.error.stack ?? ""}` : event.message);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason: unknown = event.reason;
      void diagnosticApi.reportClientError("ui.unhandled_rejection", reason instanceof Error ? `${reason.message}\n${reason.stack ?? ""}` : String(reason));
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [diagnosticApi]);

  const showSuccess = useCallback((title: string, message: string) => {
    notify(title, message, "success");
  }, [notify]);

  const { preference, resolvedTheme, setPreference, toggleTheme } = useTheme(
    token,
    useCallback((message: string) => showError("主题偏好未保存", message), [showError]),
  );

  const serviceState = useServices({ token, enabled: true, onError: showError });
  const island = useIsland({ api: serviceState.api, enabled: true, onError: showError });
  const appUpdate = useAppUpdate({ api: serviceState.api, onError: showError });
  const mcpIntegration = useMcpIntegration({
    api: serviceState.api,
    onError: showError,
    onSuccess: showSuccess,
  });
  const latestVersion = appUpdate.status?.latest_version ?? null;
  const updateAvailable = Boolean(
    latestVersion
      && latestVersion !== appUpdate.status?.current_version
      && !["idle", "checking", "up_to_date"].includes(appUpdate.status?.state ?? "idle"),
  );

  useEffect(() => {
    const status = appUpdate.status;
    if (
      !latestVersion
      || !updateAvailable
      || !["available", "unsupported", "downloaded"].includes(status?.state ?? "idle")
      || notifiedUpdateVersionsRef.current.has(latestVersion)
    ) return;

    notifiedUpdateVersionsRef.current.add(latestVersion);
    notify(
      `发现新版本 v${latestVersion}`,
      status?.can_install ? "在「常规与灵动岛」中下载并安装更新。" : "在「常规与灵动岛」中查看适合当前平台的 Release 安装包。",
      "info",
    );
  }, [appUpdate.status, latestVersion, notify, updateAvailable]);

  // Capture initial deep-linked ?service=<name> on mount.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const target = new URLSearchParams(window.location.search).get("service");
    if (target && target.trim()) {
      pendingServiceFocusRef.current = target.trim();
    }
  }, []);

  // Apply deep-linked ?service=<name> once services load when lazily opened from Dynamic Island.
  useEffect(() => {
    const target = pendingServiceFocusRef.current;
    if (!target) return;
    const exists = serviceState.services.some((service) => service.name === target);
    if (!exists) return;
    pendingServiceFocusRef.current = null;
    setActiveView("services");
    serviceState.selectService(target);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("service")) {
        url.searchParams.delete("service");
        window.history.replaceState(null, "", url);
      }
    }
  }, [serviceState, setActiveView]);

  // Handle real-time navigation requests pushed from Dynamic Island or System Tray.
  useEffect(() => {
    const request = island.settingsNavigationRequest;
    if (!request) return;
    if (request.service) {
      setActiveView("services");
      if (serviceState.services.some((service) => service.name === request.service)) {
        serviceState.selectService(request.service);
      } else {
        pendingServiceFocusRef.current = request.service;
      }
    } else if (request.view) {
      setActiveView(request.view);
    }
    island.clearSettingsNavigationRequest();
  }, [island, serviceState, setActiveView]);

  const openForm = useCallback((
    mode: "create" | "edit" | "copy",
    service: NormalizedService | null = null,
  ) => {
    openFormState(mode, service);
  }, [openFormState]);

  const changeView = useCallback((view: ViewId) => {
    setActiveView(view);
  }, [setActiveView]);

  const changeFormOpen = useCallback((nextOpen: boolean) => {
    if (nextOpen) return;
    closeForm();
  }, [closeForm]);

  const copyMcpConfig = useCallback(async (config: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("当前系统未提供剪贴板写入能力");
      await navigator.clipboard.writeText(config);
      showSuccess("MCP 配置已复制", "可粘贴到 Codex 配置或终端中使用。");
    } catch (error) {
      showError("复制 MCP 配置失败", error instanceof Error ? error.message : String(error));
    }
  }, [showError, showSuccess]);

  const handleServiceAction = useCallback(async (name: string, action: ServiceAction) => {
    const service = serviceState.services.find((candidate) => candidate.name === name);
    if (!service) return;
    if (action === "edit" || action === "copy") {
      openForm(action, service);
      return;
    }
    if (action === "delete") {
      setDeleteTarget(service);
      return;
    }
    try {
      await serviceState.runAction(name, action);
      const label = action === "start" ? "启动" : action === "stop" ? "停止" : "重启";
      notify(`${label}操作已提交`, `${name} 的最终状态会通过实时连接更新`, "info");
    } catch (error) {
      showError("服务操作失败", error instanceof Error ? error.message : String(error));
    }
  }, [notify, openForm, serviceState, setDeleteTarget, showError]);

  const submitServiceForm = useCallback(async (input: ServiceCreateInput | ServiceUpdateInput) => {
    setFormSubmitting(true);
    try {
      if (formMode === "edit" && formSource) {
        await serviceState.updateService(formSource.name, input as ServiceUpdateInput);
        showSuccess("服务配置已保存", formSource.name);
      } else {
        const created = await serviceState.createService(input as ServiceCreateInput);
        showSuccess(formMode === "copy" ? "服务副本已创建" : "服务已添加", created.name);
      }
      closeForm();
    } finally {
      setFormSubmitting(false);
    }
  }, [closeForm, formMode, formSource, serviceState, setFormSubmitting, showSuccess]);

  const confirmDelete = useCallback(async () => {
    const service = deleteTarget;
    setDeleteTarget(null);
    if (!service) return;
    try {
      await serviceState.deleteService(service.name);
      showSuccess("服务已删除", service.name);
    } catch (error) {
      showError("删除服务失败", error instanceof Error ? error.message : String(error));
    }
  }, [deleteTarget, serviceState, setDeleteTarget, showError, showSuccess]);

  const createGroup = useCallback(async () => {
    const name = groupName.trim();
    if (!name) {
      setGroupError("请输入分组名称");
      return;
    }
    if (name === "未分组") {
      setGroupError("“未分组”是系统保留区域，请使用其他名称");
      return;
    }
    setGroupSubmitting(true);
    setGroupError("");
    try {
      await serviceState.createGroup(name);
      closeGroupDialog();
      showSuccess("分组已创建", name);
    } catch (error) {
      setGroupError(error instanceof Error ? error.message : String(error));
    } finally {
      setGroupSubmitting(false);
    }
  }, [closeGroupDialog, groupName, serviceState, setGroupError, setGroupSubmitting, showSuccess]);

  const moveServiceToGroup = useCallback(async (service: string, group: string | null, position?: number) => {
    try {
      await serviceState.assignGroup(service, group, position);
      showSuccess("服务分组已更新", `${service} → ${group ?? "未分组"}`);
    } catch (error) {
      showError("调整分组失败", error instanceof Error ? error.message : String(error));
    }
  }, [serviceState, showError, showSuccess]);

  const runGroupAction = useCallback(async (
    group: string,
    action: ServiceGroupAction,
    options?: { activeOnly?: boolean },
  ) => {
    try {
      const result = await serviceState.runGroupAction(group, action, options);
      const label = action === "start" ? "启动" : action === "stop" ? "停止" : "重启";
      if (result.errors.length) {
        showError(
          `分组${label}部分失败`,
          result.errors.map((error) => `${error.service}：${error.error}`).join("；"),
        );
      } else {
        showSuccess(`分组${label}完成`, `${group}：${result.services.length} 个服务`);
      }
    } catch (error) {
      showError("分组操作失败", error instanceof Error ? error.message : String(error));
    }
  }, [serviceState, showError, showSuccess]);

  const confirmDeleteGroup = useCallback(async () => {
    const group = deleteGroupTarget;
    setDeleteGroupTarget(null);
    if (!group) return;
    try {
      await serviceState.deleteGroup(group);
      showSuccess("分组已删除", "组内服务已移至“未分组”，运行状态未改变");
    } catch (error) {
      showError("删除分组失败", error instanceof Error ? error.message : String(error));
    }
  }, [deleteGroupTarget, serviceState, setDeleteGroupTarget, showError, showSuccess]);

  const openJenkinsWorkbench = useCallback(() => {
    if (island.desktopSupported) {
      void island.openJenkins();
      return;
    }
    const query = token ? `?token=${encodeURIComponent(token)}` : "";
    window.open(`/jenkins${query}`, "_blank", "noopener,noreferrer");
  }, [island, token]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (activeView === "jenkins" || activeView === "logs") {
        bumpRefreshSignal(activeView);
        await serviceState.checkHealth();
      } else {
        await Promise.all([serviceState.loadServices(), serviceState.checkHealth()]);
      }
    } finally {
      setRefreshing(false);
    }
  }, [activeView, bumpRefreshSignal, serviceState, setRefreshing]);

  const existingNames = useMemo(() => serviceState.services.map((service) => service.name), [serviceState.services]);
  const runningCount = useMemo(
    () => serviceState.services.filter((service) => service.status === "RUNNING").length,
    [serviceState.services],
  );

  let content;
  if (activeView === "services") {
    content = (
      <ServiceControlView
        services={serviceState.services}
        groups={serviceState.groups}
        selectedName={serviceState.selectedName}
        selectedService={serviceState.selectedService}
        logs={serviceState.selectedLogs}
        logRevision={serviceState.logRevision}
        busyServices={serviceState.busyServices}
        busyGroups={serviceState.busyGroups}
        theme={resolvedTheme}
        active
        onSelect={serviceState.selectService}
        onAction={(name, action) => void handleServiceAction(name, action)}
        onAddService={() => openForm("create")}
        onCreateGroup={openGroupDialog}
        onDeleteGroup={setDeleteGroupTarget}
        onMoveService={moveServiceToGroup}
        onGroupAction={(group, action) => void runGroupAction(group, action)}
        onClearLogs={() => {
          serviceState.clearVisibleLogs();
          notify("当前视图已清空", "服务端日志文件不会被删除", "info");
        }}
      />
    );
  } else if (activeView === "jenkins") {
    content = (
      <JenkinsSettingsView
        api={serviceState.api}
        jenkinsEnabled={island.jenkinsEnabled}
        desktopSupported={island.desktopSupported}
        refreshSignal={jenkinsRefreshSignal}
        onToggleJenkinsEnabled={(enabled) => void island.setJenkinsEnabled(enabled)}
        onOpenJenkinsWorkbench={openJenkinsWorkbench}
        onError={showError}
        onSuccess={showSuccess}
      />
    );
  } else if (activeView === "logs") {
    content = <AppLogsView api={serviceState.api} refreshSignal={logRefreshSignal} />;
  } else {
    content = (
      <SettingsView
        preference={preference}
        resolvedTheme={resolvedTheme}
        updateStatus={appUpdate.status}
        updateOperation={appUpdate.operation}
        mcpStatus={mcpIntegration.status}
        mcpOperation={mcpIntegration.operation}
        islandActive={island.active}
        islandDesktopSupported={island.desktopSupported}
        islandPreferences={island.preferences}
        onPreferenceChange={(nextPreference) => void setPreference(nextPreference)}
        onToggleIsland={(nextActive) => void island.setMode(nextActive, false)}
        onIslandPreferencesChange={(patch) => void island.updatePreferences(patch)}
        onCheckForUpdates={() => void appUpdate.checkForUpdates()}
        onDownloadUpdate={() => void appUpdate.downloadUpdate()}
        onInstallUpdate={() => void appUpdate.installUpdate()}
        onInstallMcp={() => void mcpIntegration.install()}
        onRefreshMcp={() => void mcpIntegration.refreshStatus()}
        onTestMcp={() => void mcpIntegration.testConnection()}
        onCopyMcpConfig={(config) => void copyMcpConfig(config)}
        onRemoveMcp={() => void mcpIntegration.remove()}
      />
    );
  }

  const showBrowserIslandOverlay = island.loaded && !island.desktopSupported && island.active;

  return (
    <MotionConfig reducedMotion="user">
      <div className="service-console-shell" data-view={activeView} data-console-mode="settings">
        <Topbar
          activeView={activeView}
          apiStatus={serviceState.apiStatus}
          socketStatus={serviceState.socketStatus}
          resolvedTheme={resolvedTheme}
          refreshing={refreshing}
          runningCount={runningCount}
          serviceCount={serviceState.services.length}
          selectedServiceName={serviceState.selectedService?.name ?? null}
          islandActive={island.active}
          islandDesktopSupported={island.desktopSupported}
          onRefresh={() => void refresh()}
          onToggleTheme={toggleTheme}
          onToggleIsland={() => void island.setMode(!island.active, false)}
        />

        <div className="service-console-body" data-view={activeView}>
          <SidebarNav
            activeView={activeView}
            updateAvailable={updateAvailable}
            jenkinsEnabled={island.jenkinsEnabled}
            onViewChange={changeView}
          />
          <WorkspaceTransition view={activeView}>
            {content}
          </WorkspaceTransition>
        </div>

        {/* Browser preview overlay coexists non-exclusively alongside the Settings workspace */}
        {showBrowserIslandOverlay ? (
          <DynamicIsland
            surface="overlay"
            desktopSupported={false}
            jenkinsEnabled={island.jenkinsEnabled}
            services={serviceState.services}
            groups={serviceState.groups}
            busyServices={serviceState.busyServices}
            busyGroups={serviceState.busyGroups}
            socketStatus={serviceState.socketStatus}
            preferences={island.preferences}
            onServiceAction={(name, action) => handleServiceAction(name, action)}
            onGroupAction={(group, action, options) => runGroupAction(group, action, options)}
            onMoveService={moveServiceToGroup}
            onCreateGroup={(name) => serviceState.createGroup(name)}
            onUpdateService={async (name, input) => {
              const updated = await serviceState.updateService(name, input);
              showSuccess("启动命令已保存", name);
              return updated;
            }}
            onUpdatePreferences={(patch) => island.updatePreferences(patch)}
            onOpenSettings={(options) => {
              if (options?.service) {
                changeView("services");
                serviceState.selectService(options.service);
              } else if (options?.view) {
                changeView(options.view);
              }
            }}
            onOpenJenkins={openJenkinsWorkbench}
            onExitIsland={() => void island.setMode(false, false)}
          />
        ) : null}

        {formOpen ? (
          <ServiceFormDialog
            open
            mode={formMode}
            sourceService={formSource}
            existingNames={existingNames}
            groups={serviceState.groups}
            submitting={formSubmitting}
            onOpenChange={changeFormOpen}
            onSubmit={submitServiceForm}
          />
        ) : null}

        <Dialog open={groupDialogOpen} onOpenChange={(open) => !groupSubmitting && (open ? openGroupDialog() : closeGroupDialog())}>
          <DialogContent className="max-w-sm">
            <form onSubmit={(event) => { event.preventDefault(); void createGroup(); }}>
              <DialogHeader>
                <DialogTitle>新建服务分组</DialogTitle>
                <DialogDescription>创建后，可在灵动岛或服务列表中调整服务所属分组。</DialogDescription>
              </DialogHeader>
              <div className="py-4">
                <Input autoFocus value={groupName} maxLength={80} placeholder="例如：后端服务" aria-label="分组名称" onChange={(event) => { setGroupName(event.target.value); setGroupError(""); }} />
                {groupError ? <p className="mt-2 text-xs text-destructive" role="alert">{groupError}</p> : null}
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={groupSubmitting} onClick={closeGroupDialog}>取消</Button>
                <Button type="submit" disabled={groupSubmitting}>{groupSubmitting ? "创建中…" : "创建分组"}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>删除服务“{deleteTarget?.name}”</AlertDialogTitle>
              <AlertDialogDescription>
                服务定义和当前控制台日志缓存会被移除；如果服务仍在运行，后端会先停止进程。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => void confirmDelete()}>删除服务</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={Boolean(deleteGroupTarget)} onOpenChange={(open) => !open && setDeleteGroupTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>删除分组“{deleteGroupTarget}”</AlertDialogTitle>
              <AlertDialogDescription>
                组内服务会移至“未分组”，正在运行的进程不会停止。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => void confirmDeleteGroup()}>删除分组</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </MotionConfig>
  );
}

export function ServiceConsole() {
  return (
    <ToastProvider>
      <ServiceConsoleContent />
    </ToastProvider>
  );
}
