"use client";

import {
  Check,
  Copy,
  Folder,
  LoaderCircle,
  RotateCcw,
  RotateCw,
  Terminal,
  X,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { cn } from "@/lib/cn";
import { isServiceActive, statusDotColor } from "@/lib/island-logic";
import { getServiceActionDisabled, statusLabel } from "@/lib/service-logic";
import type { NormalizedService } from "@/lib/types";

export interface IslandCommandPopoverProps {
  service: NormalizedService;
  busy: boolean;
  canEdit: boolean;
  onClose: () => void;
  onSavingChange?: (saving: boolean) => void;
  onSave: (command: string, options: { restart: boolean }) => Promise<void>;
}

export function IslandCommandPopover({
  service,
  busy,
  canEdit,
  onClose,
  onSavingChange,
  onSave,
}: IslandCommandPopoverProps) {
  const reducedMotion = useReducedMotion();
  const [draft, setDraft] = useState(service.command);
  const [savingMode, setSavingMode] = useState<"save" | "restart" | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  const saving = savingMode !== null;
  const active = isServiceActive(service);
  const disabled = getServiceActionDisabled(service.status, busy);
  const trimmed = draft.trim();
  const isDirty = trimmed !== service.command.trim();
  const showSaveAndRestart = canEdit && (service.status === "RUNNING" || service.status === "FAILED");
  const saveDisabled = !canEdit || disabled.edit || saving || !isDirty || !trimmed;
  const saveAndRestartDisabled = saveDisabled || disabled.restart;

  const focusTextarea = useCallback((moveCaretToEnd = false) => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    if (moveCaretToEnd) {
      const length = el.value.length;
      try {
        el.setSelectionRange(length, length);
      } catch {
        // Ignore selection errors on unsupported environments.
      }
    }
  }, []);

  useEffect(() => {
    focusTextarea(true);
    const onWindowFocus = () => {
      if (!dialogRef.current?.contains(document.activeElement)) {
        focusTextarea(false);
      }
    };
    window.addEventListener("focus", onWindowFocus);
    return () => {
      window.removeEventListener("focus", onWindowFocus);
    };
  }, [focusTextarea]);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    onSavingChange?.(false);
  }, [onSavingChange]);

  const handleClose = useCallback(() => {
    if (saving) return;
    onClose();
  }, [onClose, saving]);

  const submitCommand = useCallback(async (restart: boolean) => {
    if (!canEdit || saving) return;
    if (disabled.edit || (restart && disabled.restart)) return;
    if (!trimmed) {
      setError("启动命令不能为空");
      focusTextarea(false);
      return;
    }
    if (!isDirty) {
      onClose();
      return;
    }

    setError("");
    setSavingMode(restart ? "restart" : "save");
    onSavingChange?.(true);
    try {
      await onSave(trimmed, { restart });
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : String(submitError));
      setSavingMode(null);
      onSavingChange?.(false);
    }
  }, [
    canEdit,
    disabled.edit,
    disabled.restart,
    focusTextarea,
    isDirty,
    onClose,
    onSave,
    onSavingChange,
    saving,
    trimmed,
  ]);

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitCommand(false);
  };

  const handleTextareaKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void submitCommand(false);
    }
  };

  const handleCopyCommand = async () => {
    if (!draft) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("当前环境未提供剪贴板写入能力");
      }
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      setError("");
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1_800);
    } catch (copyError) {
      setError(copyError instanceof Error ? copyError.message : String(copyError));
    }
  };

  const dotColor = statusDotColor(service.status);
  const dotHollow = service.status === "STOPPED" || service.status === "UNKNOWN";
  const visibleError = error || (canEdit && !trimmed ? "启动命令不能为空" : "");

  return (
    <motion.div
      data-no-drag="true"
      data-island-command-backdrop={service.name}
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reducedMotion ? 0 : 0.12, ease: [0.22, 1, 0.36, 1] }}
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/62 p-3 backdrop-blur-[2px]"
    >
      <motion.div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="islandCommandDialogTitle"
        data-no-drag="true"
        data-island-command-popover={service.name}
        initial={reducedMotion ? false : { opacity: 0, scale: 0.94, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={
          reducedMotion
            ? { duration: 0 }
            : { type: "spring", stiffness: 460, damping: 34, mass: 0.65 }
        }
        onClick={(event) => event.stopPropagation()}
        className="island-scroll max-h-full w-full max-w-[420px] overflow-y-auto rounded-[18px] border border-white/12 bg-[#0b0c10] text-[var(--island-ink)] shadow-[0_18px_44px_rgba(0,0,0,0.68),0_0_0_1px_rgba(255,255,255,0.04)]"
      >
        {/* Header */}
        <header className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="grid size-5 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/80"
              aria-hidden="true"
            >
              <Terminal className="size-3" />
            </span>
            <span
              className="size-2 shrink-0 rounded-full"
              style={{
                backgroundColor: dotHollow ? "transparent" : dotColor,
                border: dotHollow ? `1.5px solid ${dotColor}` : undefined,
                boxShadow: service.status === "RUNNING" || service.status === "FAILED"
                  ? `0 0 8px ${dotColor}`
                  : undefined,
              }}
              aria-hidden="true"
            />
            <h2
              id="islandCommandDialogTitle"
              className="min-w-0 truncate text-[12.5px] font-semibold tracking-tight text-[var(--island-ink)]"
              title={service.name}
            >
              {service.name}
            </h2>
            {service.group ? (
              <span className="shrink-0 rounded-full bg-white/[0.08] px-1.5 py-0.5 text-[9px] text-white/65">
                {service.group}
              </span>
            ) : null}
            {service.status !== "RUNNING" ? (
              <span
                className={cn(
                  "shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-medium",
                  service.status === "FAILED"
                    ? "bg-[var(--island-crimson)]/20 text-[#ff8982]"
                    : service.status === "STARTING" || service.status === "STOPPING"
                      ? "bg-[var(--island-amber)]/20 text-[#ffc457]"
                      : "bg-white/[0.07] text-white/55",
                )}
              >
                {statusLabel(service.status)}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-no-drag="true"
              disabled={!draft}
              aria-label={`复制 ${service.name} 命令`}
              title={copied ? "已复制命令" : "复制当前命令"}
              onClick={() => void handleCopyCommand()}
              className={cn(
                "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] font-medium transition-colors disabled:opacity-35",
                copied
                  ? "bg-[var(--island-emerald)]/18 text-[#6ee787]"
                  : "bg-white/[0.07] text-white/70 hover:bg-white/14 hover:text-white",
              )}
            >
              {copied ? <Check className="size-3" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
              <span>{copied ? "已复制" : "复制"}</span>
            </button>
            <button
              type="button"
              data-no-drag="true"
              disabled={saving}
              aria-label="关闭命令编辑窗口"
              title="关闭（ESC）"
              onClick={handleClose}
              className="grid size-6 cursor-pointer place-items-center rounded-full text-white/45 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-35"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="mx-3.5 border-t border-dashed border-white/12" aria-hidden="true" />

        <form onSubmit={handleFormSubmit}>
          <div className="px-3.5 pt-2.5 pb-3">
            {/* Compact working directory context */}
            <div className="flex items-center gap-1.5 rounded-[10px] border border-white/[0.06] bg-white/[0.03] px-2.5 py-1.5">
              <Folder className="size-3 shrink-0 text-white/40" aria-hidden="true" />
              <span className="shrink-0 text-[9.5px] text-white/45">目录</span>
              <span
                className="min-w-0 flex-1 truncate font-mono text-[10px] text-white/75 select-text"
                title={service.cwd}
              >
                {service.cwd}
              </span>
            </div>

            {/* Label & dirty status row */}
            <div className="mt-2.5 mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="islandCommandInput"
                className="text-[10.5px] font-medium text-white/75"
              >
                启动命令
              </label>

              {isDirty ? (
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[9.5px] text-[#ffc457]">
                    <span className="size-1.5 rounded-full bg-[var(--island-amber)]" aria-hidden="true" />
                    已修改
                  </span>
                  <button
                    type="button"
                    data-no-drag="true"
                    disabled={saving}
                    aria-label="还原命令修改"
                    onClick={() => {
                      setDraft(service.command);
                      setError("");
                      focusTextarea(true);
                    }}
                    className="inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-white/[0.07] px-1.5 py-0.5 text-[9.5px] text-white/70 transition-colors hover:bg-white/14 hover:text-white disabled:opacity-35"
                  >
                    <RotateCcw className="size-2.5" aria-hidden="true" />
                    还原
                  </button>
                </div>
              ) : (
                <span className="font-mono text-[9.5px] text-white/35">当前命令</span>
              )}
            </div>

            {/* Monospace command editor */}
            <textarea
              ref={textareaRef}
              id="islandCommandInput"
              data-no-drag="true"
              rows={5}
              value={draft}
              readOnly={!canEdit}
              disabled={saving}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              aria-label={`${service.name} 启动命令`}
              placeholder="输入服务启动命令…"
              onChange={(event) => {
                setDraft(event.target.value);
                if (error) setError("");
              }}
              onKeyDown={handleTextareaKeyDown}
              className="island-textarea-scroll block w-full resize-none rounded-[12px] border border-white/12 bg-black/55 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-[var(--island-ink)] select-text placeholder:text-white/30 outline-none transition-colors focus:border-white/32 focus:bg-black/70 focus:ring-2 focus:ring-white/10 disabled:opacity-55"
            />

            {visibleError ? (
              <p
                role="alert"
                className="mt-2 rounded-[10px] border border-[var(--island-crimson)]/35 bg-[var(--island-crimson)]/12 px-2.5 py-1.5 text-[10px] leading-snug text-[#ff8982]"
              >
                {visibleError}
              </p>
            ) : !canEdit ? (
              <p className="mt-1.5 text-[10px] text-white/45">
                当前仅支持查看与复制命令。
              </p>
            ) : disabled.edit ? (
              <p className="mt-1.5 text-[10px] text-[#ffc457]/85">
                服务当前正在处理或切换状态，完成后可保存修改。
              </p>
            ) : active ? (
              <p className="mt-1.5 text-[10px] text-white/45">
                运行中仅保存不会自动重启；点击「保存并重启」可立即生效。
              </p>
            ) : service.status === "FAILED" ? (
              <p className="mt-1.5 text-[10px] text-white/45">
                修改完成后可直接「保存并重启」以重新拉起服务。
              </p>
            ) : null}
          </div>

          {/* Action footer */}
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
            <span className="font-mono text-[9.5px] text-white/35" aria-hidden="true">
              {canEdit && isDirty ? "Ctrl/⌘+↵ 保存" : "ESC 关闭"}
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-no-drag="true"
                disabled={saving}
                onClick={handleClose}
                className="h-7 cursor-pointer rounded-full bg-white/10 px-3 text-[10.5px] font-medium text-white/80 transition-colors hover:bg-white/18 hover:text-white disabled:opacity-35"
              >
                {canEdit ? "取消" : "关闭"}
              </button>

              {canEdit ? (
                <button
                  type="submit"
                  data-no-drag="true"
                  data-island-action="save-command"
                  disabled={saveDisabled}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-[10.5px] transition-colors disabled:opacity-35",
                    showSaveAndRestart
                      ? "bg-white/14 font-medium text-white hover:bg-white/22"
                      : "bg-white font-semibold text-[#050507] hover:bg-white/90",
                  )}
                >
                  {savingMode === "save" ? (
                    <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
                  ) : null}
                  <span>{savingMode === "save" ? "保存中…" : "保存"}</span>
                </button>
              ) : null}

              {showSaveAndRestart ? (
                <button
                  type="button"
                  data-no-drag="true"
                  data-island-action="save-and-restart-command"
                  disabled={saveAndRestartDisabled}
                  onClick={() => void submitCommand(true)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white px-3 text-[10.5px] font-semibold text-[#050507] transition-colors hover:bg-white/90 disabled:opacity-35"
                >
                  {savingMode === "restart" ? (
                    <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCw className="size-3" aria-hidden="true" />
                  )}
                  <span>{savingMode === "restart" ? "处理中…" : "保存并重启"}</span>
                </button>
              ) : null}
            </div>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
