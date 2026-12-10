"use client";

import {
  Copy,
  ExternalLink,
  FlaskConical,
  LoaderCircle,
  Pencil,
  Plus,
  Server,
  Trash2,
  Workflow,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { JenkinsInstanceDialog, type JenkinsInstanceDialogMode } from "@/components/jenkins-instance-dialog";
import type { ServiceConsoleApiClient } from "@/lib/api-client";
import type { JenkinsInstance, JenkinsInstanceInput } from "@/lib/types";

interface JenkinsSettingsViewProps {
  api: ServiceConsoleApiClient;
  jenkinsEnabled: boolean;
  desktopSupported: boolean;
  refreshSignal: number;
  onToggleJenkinsEnabled: (enabled: boolean) => void | Promise<unknown>;
  onOpenJenkinsWorkbench: () => void;
  onError: (title: string, message: string) => void;
  onSuccess: (title: string, message: string) => void;
}

interface DialogState {
  mode: JenkinsInstanceDialogMode;
  source: JenkinsInstance | null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function JenkinsSettingsView({
  api,
  jenkinsEnabled,
  desktopSupported,
  refreshSignal,
  onToggleJenkinsEnabled,
  onOpenJenkinsWorkbench,
  onError,
  onSuccess,
}: JenkinsSettingsViewProps) {
  const [instances, setInstances] = useState<JenkinsInstance[]>([]);
  const [loading, setLoading] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<JenkinsInstance | null>(null);

  const reloadInstances = useCallback(async () => {
    if (!jenkinsEnabled || typeof api.listJenkinsInstances !== "function") return;
    setLoading(true);
    try {
      const next = await api.listJenkinsInstances();
      setInstances(next);
    } catch (error) {
      onError("读取 Jenkins 实例失败", errorText(error));
    } finally {
      setLoading(false);
    }
  }, [api, jenkinsEnabled, onError]);

  useEffect(() => {
    if (!jenkinsEnabled || typeof api.listJenkinsInstances !== "function") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void api.listJenkinsInstances()
        .then((next) => {
          if (!cancelled) setInstances(next);
        })
        .catch((error) => {
          if (!cancelled) onError("读取 Jenkins 实例失败", errorText(error));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, jenkinsEnabled, onError, refreshSignal]);

  const visibleInstances = jenkinsEnabled ? instances : [];

  const handleSaveInstance = useCallback(async (input: JenkinsInstanceInput) => {
    if (!dialog) return;
    setSubmitting(true);
    try {
      if (dialog.mode === "edit" && dialog.source) {
        const updated = await api.updateJenkinsInstance(dialog.source.id, input);
        onSuccess("Jenkins 实例已更新", updated.name);
      } else {
        const created = await api.createJenkinsInstance(input);
        onSuccess(dialog.mode === "copy" ? "Jenkins 实例副本已创建" : "Jenkins 实例已添加", created.name);
      }
      setDialog(null);
      await reloadInstances();
    } catch (error) {
      onError("保存 Jenkins 实例失败", errorText(error));
    } finally {
      setSubmitting(false);
    }
  }, [api, dialog, onError, onSuccess, reloadInstances]);

  const handleTestInstance = useCallback(async (instance: JenkinsInstance) => {
    setTestingId(instance.id);
    try {
      const result = await api.testJenkinsInstance(instance.id);
      if (result.ok) {
        onSuccess(
          "Jenkins 连接成功",
          result.version ? `${instance.name}（Jenkins ${result.version}）` : instance.name,
        );
      } else {
        onError("Jenkins 连接异常", `${instance.name} 返回了非预期响应`);
      }
    } catch (error) {
      onError("测试 Jenkins 连接失败", errorText(error));
    } finally {
      setTestingId((current) => (current === instance.id ? null : current));
    }
  }, [api, onError, onSuccess]);

  const confirmDelete = useCallback(async () => {
    const target = deleteTarget;
    setDeleteTarget(null);
    if (!target) return;
    try {
      await api.deleteJenkinsInstance(target.id);
      onSuccess("Jenkins 实例已删除", target.name);
      await reloadInstances();
    } catch (error) {
      onError("删除 Jenkins 实例失败", errorText(error));
    }
  }, [api, deleteTarget, onError, onSuccess, reloadInstances]);

  return (
    <main
      id="jenkinsView"
      className="no-visible-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto bg-background"
      aria-labelledby="jenkinsSettingsHeading"
    >
      <header className="flex min-h-16 items-center justify-between gap-3 border-b bg-card/75 px-5">
        <div>
          <h2 id="jenkinsSettingsHeading" className="text-[14px] font-semibold tracking-tight">Jenkins 附属能力</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            作为独立附属模块按需启用，在独立工作台窗口中管理多实例任务、参数化构建与流水线日志。
          </p>
        </div>
        {jenkinsEnabled ? (
          <Button size="sm" onClick={onOpenJenkinsWorkbench}>
            <ExternalLink className="size-3.5" aria-hidden="true" />
            打开 Jenkins 工作台
          </Button>
        ) : null}
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 px-5 py-6 max-[620px]:px-3 max-[620px]:py-4">
        <section aria-labelledby="jenkinsToggleHeading">
          <div className="mb-2">
            <h3 id="jenkinsToggleHeading" className="text-[12px] font-semibold">附属模块开关</h3>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              按需控制是否暴露 Jenkins 快捷入口，不影响灵动岛对本地服务的管理。
            </p>
          </div>

          <div className="divide-y overflow-hidden rounded-lg border bg-card">
            <div className="flex items-center justify-between gap-3 px-3 py-3">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground">
                  <Workflow className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <strong className="text-[12px] font-medium">启用 Jenkins 附属能力</strong>
                    <Badge className="rounded-md px-1.5 py-0.5 text-[9px]" variant={jenkinsEnabled ? "success" : "secondary"}>
                      {jenkinsEnabled ? "已启用" : "已关闭"}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
                    开启后会在灵动岛顶栏与系统托盘显示 Jenkins 快捷入口；点击即可打开独立工作台窗口，且不会隐藏灵动岛。关闭后将隐藏快捷入口并关闭工作台窗口。
                  </p>
                </div>
              </div>
              <Switch
                aria-label="启用 Jenkins 附属能力"
                checked={jenkinsEnabled}
                onCheckedChange={(checked) => void onToggleJenkinsEnabled(checked)}
              />
            </div>

            {jenkinsEnabled ? (
              <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                <div className="text-[10px] text-muted-foreground">
                  {desktopSupported
                    ? "工作台将以独立桌面窗口打开，可在多实例间切换、触发构建并查看实时日志。"
                    : "浏览器模式下将在独立工作台页面中打开完整 Jenkins 视图。"}
                </div>
                <Button size="sm" variant="outline" onClick={onOpenJenkinsWorkbench}>
                  <Workflow className="size-3.5" aria-hidden="true" />
                  打开 Jenkins 工作台
                </Button>
              </div>
            ) : null}
          </div>
        </section>

        {jenkinsEnabled ? (
          <section aria-labelledby="jenkinsInstancesHeading">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <h3 id="jenkinsInstancesHeading" className="text-[12px] font-semibold">Jenkins 实例</h3>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  在此管理连接凭据；日常构建触发与日志追踪请在独立 Jenkins 工作台窗口中操作。
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog({ mode: "create", source: null })}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                添加实例
              </Button>
            </div>

            <div className="overflow-hidden rounded-lg border bg-card">
              {loading && !visibleInstances.length ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  正在读取 Jenkins 实例…
                </div>
              ) : visibleInstances.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
                  <Server className="size-7 text-muted-foreground/60" strokeWidth={1.5} aria-hidden="true" />
                  <strong className="text-[12px] font-medium">尚未配置 Jenkins 实例</strong>
                  <p className="max-w-sm text-[10px] text-muted-foreground">
                    添加 Jenkins 服务地址与 API Token 后，即可从灵动岛或托盘快速打开工作台。
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-1"
                    onClick={() => setDialog({ mode: "create", source: null })}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    添加第一个实例
                  </Button>
                </div>
              ) : (
                <ul className="divide-y" aria-label="Jenkins 实例列表">
                  {visibleInstances.map((instance) => {
                    const testing = testingId === instance.id;
                    return (
                      <li key={instance.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="truncate text-[12px] font-medium">{instance.name}</strong>
                            <Badge className="rounded-md px-1.5 py-0.5 text-[9px]" variant={instance.enabled ? "success" : "secondary"}>
                              {instance.enabled ? "已启用" : "已停用"}
                            </Badge>
                            {!instance.tokenPresent ? (
                              <Badge className="rounded-md px-1.5 py-0.5 text-[9px]" variant="warning">未保存 Token</Badge>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                            {instance.baseUrl} · {instance.username}
                          </p>
                          {instance.credentialError ? (
                            <p className="mt-1 text-[10px] text-destructive">{instance.credentialError}</p>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[10px]"
                            disabled={testing}
                            onClick={() => void handleTestInstance(instance)}
                          >
                            {testing ? <LoaderCircle className="size-3 animate-spin" /> : <FlaskConical className="size-3" />}
                            测试连接
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="size-7"
                            aria-label={`编辑 ${instance.name}`}
                            title="编辑实例"
                            onClick={() => setDialog({ mode: "edit", source: instance })}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="size-7"
                            aria-label={`复制 ${instance.name}`}
                            title="复制实例"
                            onClick={() => setDialog({ mode: "copy", source: instance })}
                          >
                            <Copy className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="size-7 text-muted-foreground hover:text-destructive"
                            aria-label={`删除 ${instance.name}`}
                            title="删除实例"
                            onClick={() => setDeleteTarget(instance)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        ) : (
          <div className="rounded-lg border border-dashed bg-card/50 px-4 py-8 text-center">
            <p className="text-[12px] font-medium text-muted-foreground">Jenkins 附属能力当前处于关闭状态</p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              已保存的实例配置不会被删除；开启上方开关后即可恢复入口并打开 Jenkins 工作台。
            </p>
          </div>
        )}
      </div>

      {dialog ? (
        <JenkinsInstanceDialog
          open
          mode={dialog.mode}
          source={dialog.source}
          submitting={submitting}
          testing={Boolean(dialog.source && testingId === dialog.source.id)}
          onOpenChange={(open) => {
            if (!open && !submitting) setDialog(null);
          }}
          onSubmit={handleSaveInstance}
          onTest={dialog.mode === "edit" && dialog.source
            ? () => handleTestInstance(dialog.source!)
            : null}
        />
      ) : null}

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除 Jenkins 实例“{deleteTarget?.name}”</AlertDialogTitle>
            <AlertDialogDescription>
              将移除该实例连接配置与保存的 API Token，不会影响远端 Jenkins 服务器上的任务或构建记录。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void confirmDelete()}>
              删除实例
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
