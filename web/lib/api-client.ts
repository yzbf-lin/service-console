import {
  extractLogs,
  extractServices,
  normalizeService,
} from "./service-logic";
import {
  extractJenkinsBuilds,
  extractJenkinsInstances,
  extractJenkinsJobs,
  extractJenkinsQueue,
  normalizeJenkinsBuild,
  normalizeJenkinsBuildStages,
  normalizeJenkinsConnection,
  normalizeJenkinsInstance,
  normalizeJenkinsJob,
  normalizeJenkinsLog,
  normalizeJenkinsStageNodes,
  normalizeJenkinsTrigger,
} from "./jenkins";
import type {
  AppLogSnapshot,
  AppUpdateStatus,
  ClientDiagnosticEvent,
  IslandEdge,
  IslandPreferences,
  IslandPreferencesPatch,
  IslandStateSnapshot,
  JenkinsBuild,
  JenkinsBuildStages,
  JenkinsBuildParameterValue,
  JenkinsBuildTriggerResult,
  JenkinsConnectionResult,
  JenkinsInstance,
  JenkinsInstanceInput,
  JenkinsJob,
  JenkinsLogChunk,
  JenkinsQueueItem,
  JenkinsStageNodes,
  McpIntegrationStatus,
  NormalizedLogEntry,
  NormalizedService,
  ServiceCreateInput,
  ServiceGroupAction,
  ServiceGroupActionResult,
  ServiceLifecycleAction,
  ServiceUpdateInput,
  ThemePreference,
  UiPreferencesSnapshot,
  ViewId,
} from "./types";
import { errorMessage, isRecord } from "./utils";

export class ApiError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(message: string, status: number, payload: unknown = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

export function tokenFromSearch(search: string): string {
  return new URLSearchParams(search).get("token") || "";
}

export interface ApiClientOptions {
  token?: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
}

export interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
}

export interface ServiceConsoleApiClient {
  request<T>(path: string, options?: RequestOptions): Promise<T>;
  getAppLogs(signal?: AbortSignal): Promise<AppLogSnapshot>;
  reportClientError(event: ClientDiagnosticEvent, message: string): Promise<void>;
  checkHealth(): Promise<boolean>;
  listServices(): Promise<NormalizedService[]>;
  listServiceGroups(): Promise<string[]>;
  createServiceGroup(name: string): Promise<string>;
  deleteServiceGroup(name: string): Promise<NormalizedService[]>;
  assignServiceGroup(name: string, group: string | null, position?: number): Promise<NormalizedService[]>;
  runServiceGroupAction(
    group: string,
    action: ServiceGroupAction,
    options?: { activeOnly?: boolean },
  ): Promise<ServiceGroupActionResult>;
  createService(input: ServiceCreateInput): Promise<NormalizedService>;
  updateService(name: string, input: ServiceUpdateInput): Promise<NormalizedService>;
  deleteService(name: string): Promise<void>;
  runServiceAction(name: string, action: ServiceLifecycleAction): Promise<NormalizedService>;
  startService(name: string): Promise<NormalizedService>;
  stopService(name: string): Promise<NormalizedService>;
  restartService(name: string): Promise<NormalizedService>;
  getLogs(name: string, tail?: number): Promise<NormalizedLogEntry[]>;
  getUiPreferences(): Promise<UiPreferencesSnapshot>;
  updateUiPreferences(patch: { theme?: ThemePreference; jenkins_enabled?: boolean }): Promise<UiPreferencesSnapshot & { island?: IslandStateSnapshot }>;
  updateTheme(theme: ThemePreference): Promise<ThemePreference>;
  getIslandState(): Promise<IslandStateSnapshot>;
  updateIslandPreferences(patch: IslandPreferencesPatch): Promise<IslandStateSnapshot>;
  setIslandMode(active: boolean, restoreMain?: boolean): Promise<IslandStateSnapshot>;
  setIslandLayout(expanded: boolean, width: number, height: number, interactive?: boolean): Promise<IslandStateSnapshot>;
  startIslandDrag(): Promise<IslandStateSnapshot>;
  openSettingsFromIsland(options?: { view?: ViewId | null; service?: string | null }): Promise<IslandStateSnapshot>;
  openJenkinsFromIsland(): Promise<IslandStateSnapshot>;
  openMainFromIsland(options?: { view?: ViewId | null; service?: string | null; keepIsland?: boolean }): Promise<IslandStateSnapshot>;
  quitApp(): Promise<{ quitting: boolean }>;
  cancelQuitApp(): Promise<void>;
  getAppUpdateStatus(): Promise<AppUpdateStatus>;
  checkAppUpdate(): Promise<AppUpdateStatus>;
  downloadAppUpdate(): Promise<AppUpdateStatus>;
  installAppUpdate(): Promise<AppUpdateStatus>;
  getMcpIntegrationStatus(): Promise<McpIntegrationStatus>;
  installMcpIntegration(): Promise<McpIntegrationStatus>;
  testMcpIntegration(): Promise<McpIntegrationStatus>;
  removeMcpIntegration(): Promise<McpIntegrationStatus>;
  listJenkinsInstances(): Promise<JenkinsInstance[]>;
  createJenkinsInstance(input: JenkinsInstanceInput): Promise<JenkinsInstance>;
  updateJenkinsInstance(id: string, input: JenkinsInstanceInput): Promise<JenkinsInstance>;
  deleteJenkinsInstance(id: string): Promise<void>;
  testJenkinsInstance(id: string): Promise<JenkinsConnectionResult>;
  listJenkinsJobs(id: string, folder?: string, query?: string): Promise<JenkinsJob[]>;
  getJenkinsJob(id: string, job: string, includeParameterOptions?: boolean): Promise<JenkinsJob>;
  resolveJenkinsJobParameters(
    id: string,
    job: string,
    parameters: Record<string, JenkinsBuildParameterValue>,
  ): Promise<JenkinsJob>;
  listJenkinsBuilds(id: string, job: string, limit?: number): Promise<JenkinsBuild[]>;
  getJenkinsBuild(id: string, job: string, number: number): Promise<JenkinsBuild>;
  getJenkinsBuildStages(id: string, job: string, number: number): Promise<JenkinsBuildStages>;
  getJenkinsStageNodes(id: string, job: string, number: number, stageId: string): Promise<JenkinsStageNodes>;
  triggerJenkinsBuild(
    id: string,
    job: string,
    parameters: Record<string, JenkinsBuildParameterValue>,
  ): Promise<JenkinsBuildTriggerResult>;
  stopJenkinsBuild(id: string, job: string, number: number): Promise<void>;
  listJenkinsQueue(id: string): Promise<JenkinsQueueItem[]>;
  cancelJenkinsQueueItem(id: string, queueId: number): Promise<void>;
  getJenkinsBuildLog(id: string, job: string, number: number, start?: number): Promise<JenkinsLogChunk>;
}

function responseRecord(payload: unknown, key: string): Record<string, unknown> {
  if (!isRecord(payload) || !isRecord(payload[key])) {
    throw new ApiError(`响应缺少 ${key} 字段`, 0, payload);
  }
  return payload[key];
}

function normalizeIslandEdge(value: unknown): IslandEdge {
  return value === "left" || value === "right" || value === "bottom" ? value : "top";
}

function normalizeIslandPreferences(raw: unknown): IslandPreferences {
  const source = isRecord(raw) ? raw : {};
  const ratio = Number(source.offset_ratio);
  const hoverDelay = Number(source.hover_delay_ms);
  return {
    edge: normalizeIslandEdge(source.edge),
    offset_ratio: Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0.5,
    hover_delay_ms: Number.isFinite(hoverDelay) ? Math.min(1_000, Math.max(0, Math.round(hoverDelay))) : 220,
    auto_expand_on_failure: source.auto_expand_on_failure !== false,
    hide_main_window: false,
    show_compact_dots: source.show_compact_dots !== false,
  };
}

export function normalizeIslandState(raw: unknown): IslandStateSnapshot {
  const source = isRecord(raw) ? raw : {};
  return {
    desktop_supported: Boolean(source.desktop_supported),
    active: Boolean(source.active),
    expanded: Boolean(source.expanded),
    jenkins_enabled: source.jenkins_enabled !== false,
    preferences: normalizeIslandPreferences(source.preferences),
  };
}

function joinUrl(baseUrl: string, path: string): string {
  if (!baseUrl) return path;
  return new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`).toString();
}

function jenkinsPath(instanceId: string, suffix = ""): string {
  return `/api/jenkins/instances/${encodeURIComponent(instanceId)}${suffix}`;
}

function serviceGroupPath(group: string, suffix = ""): string {
  return `/api/service-groups/${encodeURIComponent(group)}${suffix}`;
}

function withQuery(path: string, values: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== "") query.set(key, String(value));
  });
  const encoded = query.toString();
  return encoded ? `${path}?${encoded}` : path;
}

export function createApiClient(options: ApiClientOptions = {}): ServiceConsoleApiClient {
  const token = options.token || "";
  const baseUrl = options.baseUrl || "";
  const fetcher = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const recentDiagnostics = new Map<string, number>();

  async function request<T>(path: string, requestOptions: RequestOptions = {}): Promise<T> {
    const headers = new Headers(requestOptions.headers || {});
    headers.set("Accept", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);

    let body = requestOptions.body;
    if (body !== undefined && body !== null && typeof body !== "string") {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await fetcher(joinUrl(baseUrl, path), {
        ...requestOptions,
        headers,
        body: body as BodyInit | null | undefined,
      });
    } catch (error) {
      throw new ApiError(
        `连接服务端失败：${error instanceof Error ? error.message : String(error)}`,
        0,
      );
    }

    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }
    if (!response.ok) {
      throw new ApiError(
        errorMessage(payload, `请求失败（HTTP ${response.status}）`),
        response.status,
        payload,
      );
    }
    return payload as T;
  }

  async function runServiceAction(
    name: string,
    action: ServiceLifecycleAction,
  ): Promise<NormalizedService> {
    const payload = await request<unknown>(`/api/services/${encodeURIComponent(name)}/${action}`, {
      method: "POST",
    });
    return normalizeService(responseRecord(payload, "service"), name);
  }

  return {
    request,
    getAppLogs(signal) {
      return request<AppLogSnapshot>("/api/app-logs?limit=500", { signal, cache: "no-store" });
    },
    async reportClientError(event, message) {
      // Logging must never delay an operation, recurse on failure or flood the server.
      const safeMessage = (token ? message.split(token).join("[redacted]") : message).slice(0, 4_000);
      const key = `${event}:${safeMessage}`;
      const now = Date.now();
      for (const [entry, time] of recentDiagnostics) {
        if (now - time >= 60_000) recentDiagnostics.delete(entry);
      }
      if (recentDiagnostics.has(key) || recentDiagnostics.size >= 20) return;
      recentDiagnostics.set(key, now);
      try {
        await request<void>("/api/app-logs", {
          method: "POST",
          body: { event, message: safeMessage },
          signal: AbortSignal.timeout(3_000),
        });
      } catch {
        // The controller may be offline. Do not generate another diagnostic request.
      }
    },
    async checkHealth() {
      const payload = await request<unknown>("/api/health");
      if (!isRecord(payload) || payload.status === undefined) return true;
      return ["ok", "healthy"].includes(String(payload.status).toLowerCase());
    },
    async listServices() {
      return extractServices(await request<unknown>("/api/services"));
    },
    async listServiceGroups() {
      const payload = await request<unknown>("/api/service-groups");
      return isRecord(payload) && Array.isArray(payload.groups)
        ? payload.groups.map(String).filter(Boolean)
        : [];
    },
    async createServiceGroup(name) {
      const payload = await request<unknown>("/api/service-groups", {
        method: "POST",
        body: { name },
      });
      if (!isRecord(payload) || typeof payload.group !== "string") {
        throw new ApiError("响应缺少 group 字段", 0, payload);
      }
      return payload.group;
    },
    async deleteServiceGroup(name) {
      return extractServices(await request<unknown>(serviceGroupPath(name), { method: "DELETE" }));
    },
    async assignServiceGroup(name, group, position) {
      const payload = await request<unknown>(`/api/services/${encodeURIComponent(name)}/group`, {
        method: "PUT",
        body: { group, ...(position === undefined ? {} : { position }) },
      });
      const changed = extractServices(payload);
      return changed.length
        ? changed
        : [normalizeService(responseRecord(payload, "service"), name)];
    },
    async runServiceGroupAction(group, action, options) {
      const path = action === "restart" && options?.activeOnly
        ? serviceGroupPath(group, `/${action}?active_only=true`)
        : serviceGroupPath(group, `/${action}`);
      const payload = await request<unknown>(path, { method: "POST" });
      const result = responseRecord(payload, "result");
      const errors = Array.isArray(result.errors)
        ? result.errors.filter(isRecord).map((error) => ({
          service: String(error.service ?? ""),
          error: String(error.error ?? "unknown error"),
        }))
        : [];
      return {
        group: String(result.group ?? group),
        action: String(result.action ?? action) as ServiceGroupAction,
        services: extractServices({ services: result.services }),
        errors,
      };
    },
    async createService(input) {
      const payload = await request<unknown>("/api/services", { method: "POST", body: input });
      return normalizeService(responseRecord(payload, "service"), input.name);
    },
    async updateService(name, input) {
      const payload = await request<unknown>(`/api/services/${encodeURIComponent(name)}`, {
        method: "PUT",
        body: input,
      });
      return normalizeService(responseRecord(payload, "service"), name);
    },
    async deleteService(name) {
      await request<unknown>(`/api/services/${encodeURIComponent(name)}`, { method: "DELETE" });
    },
    runServiceAction,
    startService(name) {
      return runServiceAction(name, "start");
    },
    stopService(name) {
      return runServiceAction(name, "stop");
    },
    restartService(name) {
      return runServiceAction(name, "restart");
    },
    async getLogs(name, tail = 500) {
      const query = new URLSearchParams({ tail: String(tail) });
      return extractLogs(await request<unknown>(
        `/api/services/${encodeURIComponent(name)}/logs?${query.toString()}`,
      ));
    },
    async getUiPreferences() {
      const payload = await request<unknown>("/api/ui-preferences", { cache: "no-store" });
      const source = isRecord(payload) ? payload : {};
      const theme = ["system", "light", "dark"].includes(String(source.theme))
        ? source.theme as ThemePreference
        : "system";
      return {
        theme,
        jenkins_enabled: source.jenkins_enabled !== false,
      };
    },
    async updateUiPreferences(patch) {
      const payload = await request<unknown>("/api/ui-preferences", {
        method: "PUT",
        body: patch,
        keepalive: true,
      });
      const source = isRecord(payload) ? payload : {};
      const theme = ["system", "light", "dark"].includes(String(source.theme))
        ? source.theme as ThemePreference
        : (patch.theme ?? "system");
      const jenkinsEnabled = typeof source.jenkins_enabled === "boolean"
        ? source.jenkins_enabled
        : (patch.jenkins_enabled ?? true);
      return {
        theme,
        jenkins_enabled: jenkinsEnabled,
        ...(isRecord(source.island) ? { island: normalizeIslandState(source.island) } : {}),
      };
    },
    async updateTheme(theme) {
      const payload = await request<unknown>("/api/ui-preferences", {
        method: "PUT",
        body: { theme },
        keepalive: true,
      });
      return isRecord(payload) && ["system", "light", "dark"].includes(String(payload.theme))
        ? payload.theme as ThemePreference
        : theme;
    },
    async getIslandState() {
      const payload = await request<unknown>("/api/island", { cache: "no-store" });
      return normalizeIslandState(responseRecord(payload, "island"));
    },
    async updateIslandPreferences(patch) {
      const payload = await request<unknown>("/api/island/preferences", {
        method: "PUT",
        body: patch,
        keepalive: true,
      });
      return normalizeIslandState(responseRecord(payload, "island"));
    },
    async setIslandMode(active, restoreMain = false) {
      const payload = await request<unknown>("/api/island/mode", {
        method: "POST",
        body: { active, restore_main: restoreMain },
      });
      return normalizeIslandState(responseRecord(payload, "island"));
    },
    async setIslandLayout(expanded, width, height, interactive) {
      const payload = await request<unknown>("/api/island/layout", {
        method: "POST",
        body: {
          expanded,
          width,
          height,
          ...(interactive ? { interactive: true } : {}),
        },
      });
      return normalizeIslandState(responseRecord(payload, "island"));
    },
    async startIslandDrag() {
      const payload = await request<unknown>("/api/island/drag", { method: "POST" });
      return normalizeIslandState(responseRecord(payload, "island"));
    },
    async openSettingsFromIsland(options = {}) {
      const payload = await request<unknown>("/api/island/open-settings", {
        method: "POST",
        body: {
          view: options.view ?? null,
          service: options.service ?? null,
        },
      });
      return normalizeIslandState(responseRecord(payload, "island"));
    },
    async openJenkinsFromIsland() {
      const payload = await request<unknown>("/api/island/open-jenkins", {
        method: "POST",
      });
      return normalizeIslandState(responseRecord(payload, "island"));
    },
    async openMainFromIsland(options = {}) {
      const payload = await request<unknown>("/api/island/open-settings", {
        method: "POST",
        body: {
          view: options.view ?? (options.service ? "services" : "general"),
          service: options.service ?? null,
        },
      });
      return normalizeIslandState(responseRecord(payload, "island"));
    },
    async quitApp() {
      const payload = await request<unknown>("/api/app/quit", {
        method: "POST",
        keepalive: true,
      });
      return {
        quitting: isRecord(payload) ? Boolean(payload.quitting) : true,
      };
    },
    async cancelQuitApp() {
      await request<unknown>("/api/app/quit-cancel", {
        method: "POST",
        keepalive: true,
      });
    },
    async getAppUpdateStatus() {
      const payload = await request<unknown>("/api/app-update");
      return responseRecord(payload, "update") as unknown as AppUpdateStatus;
    },
    async checkAppUpdate() {
      const payload = await request<unknown>("/api/app-update/check", { method: "POST" });
      return responseRecord(payload, "update") as unknown as AppUpdateStatus;
    },
    async downloadAppUpdate() {
      const payload = await request<unknown>("/api/app-update/download", { method: "POST" });
      return responseRecord(payload, "update") as unknown as AppUpdateStatus;
    },
    async installAppUpdate() {
      const payload = await request<unknown>("/api/app-update/install", { method: "POST" });
      return responseRecord(payload, "update") as unknown as AppUpdateStatus;
    },
    async getMcpIntegrationStatus() {
      const payload = await request<unknown>("/api/mcp-integration");
      return responseRecord(payload, "mcp") as unknown as McpIntegrationStatus;
    },
    async installMcpIntegration() {
      const payload = await request<unknown>("/api/mcp-integration/install", { method: "POST" });
      return responseRecord(payload, "mcp") as unknown as McpIntegrationStatus;
    },
    async testMcpIntegration() {
      const payload = await request<unknown>("/api/mcp-integration/test", { method: "POST" });
      return responseRecord(payload, "mcp") as unknown as McpIntegrationStatus;
    },
    async removeMcpIntegration() {
      const payload = await request<unknown>("/api/mcp-integration", { method: "DELETE" });
      return responseRecord(payload, "mcp") as unknown as McpIntegrationStatus;
    },
    async listJenkinsInstances() {
      return extractJenkinsInstances(await request<unknown>("/api/jenkins/instances"));
    },
    async createJenkinsInstance(input) {
      const payload = await request<unknown>("/api/jenkins/instances", { method: "POST", body: input });
      return normalizeJenkinsInstance(responseRecord(payload, "instance"));
    },
    async updateJenkinsInstance(id, input) {
      const payload = await request<unknown>(jenkinsPath(id), { method: "PUT", body: input });
      return normalizeJenkinsInstance(responseRecord(payload, "instance"));
    },
    async deleteJenkinsInstance(id) {
      await request<unknown>(jenkinsPath(id), { method: "DELETE" });
    },
    async testJenkinsInstance(id) {
      return normalizeJenkinsConnection(await request<unknown>(jenkinsPath(id, "/test"), { method: "POST" }));
    },
    async listJenkinsJobs(id, folder = "", query = "") {
      return extractJenkinsJobs(await request<unknown>(withQuery(jenkinsPath(id, "/jobs"), { folder, query })));
    },
    async getJenkinsJob(id, job, includeParameterOptions = false) {
      const payload = await request<unknown>(withQuery(jenkinsPath(id, "/job"), {
        job,
        include_parameter_options: includeParameterOptions || undefined,
      }));
      return normalizeJenkinsJob(responseRecord(payload, "job"));
    },
    async resolveJenkinsJobParameters(id, job, parameters) {
      const payload = await request<unknown>(withQuery(jenkinsPath(id, "/job/parameters"), { job }), {
        method: "POST",
        body: { parameters },
      });
      return normalizeJenkinsJob(responseRecord(payload, "job"));
    },
    async listJenkinsBuilds(id, job, limit = 30) {
      return extractJenkinsBuilds(await request<unknown>(withQuery(jenkinsPath(id, "/builds"), { job, limit })));
    },
    async getJenkinsBuild(id, job, number) {
      return normalizeJenkinsBuild(await request<unknown>(withQuery(
        jenkinsPath(id, `/builds/${number}`),
        { job },
      )));
    },
    async getJenkinsBuildStages(id, job, number) {
      return normalizeJenkinsBuildStages(await request<unknown>(withQuery(
        jenkinsPath(id, `/builds/${number}/stages`),
        { job },
      )));
    },
    async getJenkinsStageNodes(id, job, number, stageId) {
      return normalizeJenkinsStageNodes(await request<unknown>(withQuery(
        jenkinsPath(id, `/builds/${number}/stages/${encodeURIComponent(stageId)}/nodes`),
        { job },
      )));
    },
    async triggerJenkinsBuild(id, job, parameters) {
      return normalizeJenkinsTrigger(await request<unknown>(withQuery(jenkinsPath(id, "/builds"), { job }), {
        method: "POST",
        body: { parameters },
      }));
    },
    async stopJenkinsBuild(id, job, number) {
      await request<unknown>(withQuery(jenkinsPath(id, `/builds/${number}/stop`), { job }), { method: "POST" });
    },
    async listJenkinsQueue(id) {
      return extractJenkinsQueue(await request<unknown>(jenkinsPath(id, "/queue")));
    },
    async cancelJenkinsQueueItem(id, queueId) {
      await request<unknown>(jenkinsPath(id, `/queue/${queueId}/cancel`), { method: "POST" });
    },
    async getJenkinsBuildLog(id, job, number, start = 0) {
      return normalizeJenkinsLog(await request<unknown>(withQuery(
        jenkinsPath(id, `/builds/${number}/log`),
        { job, start },
      )));
    },
  };
}
