"use client";

import { LoaderCircle, Power, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";

export interface QuitConfirmDialogProps {
  runningCount: number;
  runningServiceNames?: string[];
  onConfirm: () => void | Promise<unknown>;
  onCancel: () => void | Promise<unknown>;
}

const MAX_VISIBLE_SERVICE_CHIPS = 3;

export function QuitConfirmDialog({
  runningCount,
  runningServiceNames = [],
  onConfirm,
  onCancel,
}: QuitConfirmDialogProps) {
  const reducedMotion = useReducedMotion();
  const [quitting, setQuitting] = useState(false);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  const effectiveRunningCount = Math.max(runningCount, runningServiceNames.length);
  const visibleNames = runningServiceNames.slice(0, MAX_VISIBLE_SERVICE_CHIPS);
  const overflowCount = Math.max(0, effectiveRunningCount - visibleNames.length);

  const handleCancel = useCallback(() => {
    if (quitting) return;
    void Promise.resolve(onCancel()).catch(() => undefined);
  }, [onCancel, quitting]);

  const handleConfirm = useCallback(() => {
    if (quitting) return;
    setQuitting(true);
    void Promise.resolve(onConfirm())
      .then((result) => {
        if (result === false) setQuitting(false);
      })
      .catch(() => {
        setQuitting(false);
      });
  }, [onConfirm, quitting]);

  useEffect(() => {
    cancelButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        handleCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleCancel]);

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-transparent p-4">
      <motion.div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="quitConfirmTitle"
        aria-describedby="quitConfirmDesc"
        data-surface-style="island"
        initial={reducedMotion ? false : { opacity: 0, scale: 0.94, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={
          reducedMotion
            ? { duration: 0 }
            : { type: "spring", stiffness: 440, damping: 34, mass: 0.68 }
        }
        className="island-shell quit-confirm-card relative w-full max-w-[404px] overflow-hidden rounded-[24px] border border-white/10 select-none"
      >
        {/* Header matching Dynamic Island hardware bar */}
        <header className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="relative inline-flex size-2.5 shrink-0 items-center justify-center" aria-hidden="true">
              <span
                className="island-led-ring absolute inset-0 rounded-full"
                style={{ backgroundColor: "var(--island-crimson)" }}
              />
              <span
                className="relative size-2.5 rounded-full"
                style={{
                  backgroundColor: "var(--island-crimson)",
                  boxShadow: "0 0 8px var(--island-crimson)",
                }}
              />
            </span>
            <h1
              id="quitConfirmTitle"
              className="truncate text-[13px] font-semibold tracking-tight text-[var(--island-ink)]"
            >
              退出 Service Console
            </h1>
            {effectiveRunningCount > 0 ? (
              <span className="shrink-0 rounded-full bg-white/[0.08] px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-white/75">
                活跃 {effectiveRunningCount}
              </span>
            ) : null}
          </div>

          <button
            type="button"
            disabled={quitting}
            aria-label="取消退出"
            onClick={handleCancel}
            className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-white/45 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </header>

        {/* CodeIsland dashed hairline divider */}
        <div className="mx-3.5 border-t border-dashed border-white/12" aria-hidden="true" />

        {/* Concentric obsidian inner surface card */}
        <div className="mx-3 mt-2.5 rounded-[14px] border border-white/[0.07] bg-[var(--island-surface)] px-3.5 py-3">
          <p id="quitConfirmDesc" className="text-[11.5px] leading-relaxed text-white/80">
            {effectiveRunningCount > 0
              ? `确认退出吗？将停止当前正在运行的 ${effectiveRunningCount} 个托管服务，并结束后台系统托盘运行。`
              : "确认退出吗？程序将完全关闭并从系统托盘移除。"}
          </p>

          {visibleNames.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5" aria-label="运行中的服务">
              {visibleNames.map((name) => (
                <span
                  key={name}
                  className="inline-flex max-w-[148px] items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-white/85"
                >
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: "var(--island-emerald)",
                      boxShadow: "0 0 6px var(--island-emerald)",
                    }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{name}</span>
                </span>
              ))}
              {overflowCount > 0 ? (
                <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--island-ink-muted)]">
                  +{overflowCount}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Pill action bar */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-3">
          <span className="pl-1 font-mono text-[10px] text-white/35" aria-hidden="true">
            ESC 取消
          </span>

          <div className="flex items-center gap-1.5">
            <button
              ref={cancelButtonRef}
              type="button"
              disabled={quitting}
              onClick={handleCancel}
              className="h-7 cursor-pointer rounded-full bg-white/10 px-3.5 text-[11px] font-medium text-white/85 outline-none transition-colors hover:bg-white/18 hover:text-white focus-visible:ring-2 focus-visible:ring-white/35 disabled:opacity-40"
            >
              取消
            </button>
            <button
              type="button"
              disabled={quitting}
              onClick={handleConfirm}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--island-crimson)]/22 px-3.5 text-[11px] font-semibold text-[#ff7b72] ring-1 ring-[var(--island-crimson)]/35 outline-none transition-colors hover:bg-[var(--island-crimson)] hover:text-white hover:ring-[var(--island-crimson)] focus-visible:ring-2 focus-visible:ring-[var(--island-crimson)]/60 disabled:opacity-50"
            >
              {quitting ? (
                <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
              ) : (
                <Power className="size-3" aria-hidden="true" />
              )}
              <span>{quitting ? "正在退出…" : "确认退出"}</span>
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
