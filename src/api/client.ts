import type {
  AccountSummary,
  AiMergeOut,
  AutoMergeAccepted,
  AutoMergeProgress,
  BatchConsolidateAccepted,
  CollectReport,
  ConsolidateSiteOut,
  DeviceToken,
  DeviceTokenCreated,
  ManagedUser,
  MergeCandidate,
  MergeCandidateRules,
  MergeCapabilities,
  MergeQueuePage,
  MergeRaceOut,
  MergeSiteDetail,
  MergeSiteMasterRules,
  PoolDebugResult,
  PoolImportResult,
  PoolOptimizeResult,
  PoolPage,
  PoolRules,
  PoolSource,
  PublishPreview,
  PublishTaskAccepted,
  PublishTaskProgress,
  SafeMergeOut,
  ScanReport,
  SessionState,
  Source,
  SourceCollectAsyncPayload,
  SourceCollectTaskAccepted,
  SourceCollectTaskProgress,
  SourceCreatePayload,
  SourcePage,
  SourceTestAccepted,
  SourceTestProgress,
  SourceType,
  SourceUpdatePayload,
} from "./types";

type Params = Record<string, string | number | boolean | null | undefined>;

/** 后端返回 401 时抛这个，路由守卫据此跳登录页而不是弹一个看不懂的报错。 */
export class UnauthorizedError extends Error {
  constructor(message = "需要登录") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

/** 注册全局 401 回调，用于在会话中途过期时清空本地认证态并引导重新登录。 */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

const AUTH_EXEMPT_401_PATHS = new Set([
  "/auth/me",
  "/auth/accounts",
  "/auth/login",
  "/auth/register",
  "/auth/admin/login",
]);

function query(params?: Params): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  const value = search.toString();
  return value ? `?${value}` : "";
}

type RequestOptions = RequestInit & { params?: Params; timeoutMs?: number };

const DEFAULT_TIMEOUT_MS = 30_000;

async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const { params, timeoutMs, signal, ...rest } = init ?? {};
  const headers: Record<string, string> = { "Content-Type": "application/json" };

  const effectiveTimeoutMs = timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : timeoutMs;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let effectiveSignal = signal;
  if (effectiveTimeoutMs > 0) {
    controller = new AbortController();
    effectiveSignal = controller.signal;
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener("abort", () => controller?.abort(signal.reason), { once: true });
    }
    timer = setTimeout(() => controller?.abort(new Error("请求超时")), effectiveTimeoutMs);
  }

  let response: Response;
  try {
    response = await fetch(`/api/v1${path}${query(params)}`, {
      ...rest,
      signal: effectiveSignal,
      headers: { ...headers, ...rest.headers },
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  if (!response.ok) {
    let detail = `请求失败（HTTP ${response.status}）`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // Keep the HTTP fallback when the proxy returns a non-JSON error.
    }
    if (response.status === 401) {
      if (!AUTH_EXEMPT_401_PATHS.has(path)) onUnauthorized?.();
      throw new UnauthorizedError(detail);
    }
    throw new Error(detail);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

export const api = {
  // -------------------------------------------------------------- 采集源（B 端）
  listSources: (params: Params) => request<SourcePage>("/sources", { params }),
  supportedSourceTypes: () => request<SourceType[]>("/sources/supported"),
  createSource: (payload: string | SourceCreatePayload) =>
    request<Source>("/sources", {
      method: "POST",
      ...json(typeof payload === "string" ? { url: payload } : payload),
    }),
  updateSource: (id: number, patch: boolean | SourceUpdatePayload) =>
    request<Source>(`/sources/${id}`, {
      method: "PATCH",
      ...json(typeof patch === "boolean" ? { enabled: patch } : patch),
    }),
  deleteSource: (id: number) => request<void>(`/sources/${id}`, { method: "DELETE" }),
  resetSourceCursor: (id: number) =>
    request<void>(`/sources/${id}/reset-cursor`, { method: "POST" }),
  collectSource: (id: number) =>
    request<CollectReport>(`/sources/${id}/collect`, { method: "POST" }),
  startCollectSourceAsync: (id: number, payload: SourceCollectAsyncPayload = {}) =>
    request<SourceCollectTaskAccepted>(`/sources/${id}/collect-async`, {
      method: "POST",
      ...json(payload),
    }),
  sourceCollectProgress: (task_id: string) =>
    request<SourceCollectTaskProgress>(`/sources/collect-tasks/${task_id}`),

  // -------------------------------------------------------------- 账户、设备凭据与人员管理
  me: () => request<SessionState>("/auth/me"),
  accounts: () => request<AccountSummary>("/auth/accounts"),
  login: (username: string, password: string) =>
    request<SessionState>("/auth/login", { method: "POST", ...json({ username, password }) }),
  register: (username: string, password: string, code = "") =>
    request<SessionState>("/auth/register", {
      method: "POST",
      ...json({ username, password, code }),
    }),
  adminLogin: (password: string) =>
    request<SessionState>("/auth/admin/login", { method: "POST", ...json({ password }) }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  devices: () => request<DeviceToken[]>("/auth/tokens"),
  createDevice: (device_name: string) =>
    request<DeviceTokenCreated>("/auth/tokens", { method: "POST", ...json({ device_name }) }),
  revokeDevice: (token_id: number) =>
    request<void>(`/auth/tokens/${token_id}`, { method: "DELETE" }),
  users: () => request<ManagedUser[]>("/auth/users"),
  updateUser: (user_id: number, patch: { role?: string; is_active?: boolean }) =>
    request<ManagedUser>(`/auth/users/${user_id}`, { method: "PATCH", ...json(patch) }),

  // -------------------------------------------------------------- 候选源池（B 端）
  scan: (source_type: SourceType = "book", limit?: number) =>
    request<ScanReport>("/reader/scan", { method: "POST", params: { source_type, limit } }),
  pool: (params: {
    source_type?: SourceType;
    q?: string;
    state?: string;
    sort?: string;
    limit?: number;
    offset?: number;
  }) => request<PoolPage>("/pool", { params }),
  patchPoolSource: (
    source_type: SourceType,
    url_id: number,
    payload: { enabled?: boolean; weight?: number; reset_failures?: boolean },
  ) => request<PoolSource>(`/pool/${source_type}/${url_id}`, { method: "PATCH", ...json(payload) }),
  poolRules: (source_type: SourceType, url_id: number) =>
    request<PoolRules>(`/pool/${source_type}/${url_id}/rules`),
  savePoolRules: (
    source_type: SourceType,
    url_id: number,
    rules: Record<string, unknown>,
    updated_at: string,
  ) =>
    request<PoolRules>(`/pool/${source_type}/${url_id}/rules`, {
      method: "PUT",
      ...json({ rules, updated_at }),
    }),
  optimizePoolRss: (url_id: number) =>
    request<PoolOptimizeResult>(`/pool/rss/${url_id}/optimize`, { method: "POST" }),
  importPoolSources: (source_type: SourceType, sources: Record<string, unknown>[]) =>
    request<PoolImportResult>("/pool/import", {
      method: "POST",
      ...json({ source_type, sources }),
    }),
  debugPoolSource: (url_id: number, keyword: string) =>
    request<PoolDebugResult>("/pool/debug", {
      method: "POST",
      timeoutMs: 120_000,
      ...json({ url_id, keyword }),
    }),
  patchPoolSources: (source_type: SourceType, url_ids: number[], enabled: boolean) =>
    request<{ updated: number }>(`/pool/batch/${source_type}`, {
      method: "PATCH",
      ...json({ url_ids, enabled }),
    }),
  patchPoolByLatestTest: (source_type: SourceType, outcome: "success" | "failure") =>
    request<{ updated: number }>(`/pool/batch/${source_type}/latest-test/${outcome}`, {
      method: "PATCH",
    }),

  //  批量测试。202 立刻返回，进度轮询 testProgress。
  testSources: (payload: {
    source_type?: SourceType;
    limit?: number;
    untested_only?: boolean;
    url_ids?: number[];
  }) => request<SourceTestAccepted>("/pool/test", { method: "POST", ...json(payload) }),
  testAllSources: (source_type: SourceType) =>
    request<SourceTestAccepted>("/pool/test/all", { method: "POST", params: { source_type } }),
  testProgress: (task_id: string) => request<SourceTestProgress>(`/pool/test/${task_id}`),
  clearTestQueue: () => request<{ cancelled: number }>("/pool/test/queue", { method: "DELETE" }),
  resetScores: (source_type: SourceType, url_id?: number) =>
    request<{ reset: number }>(`/pool/test/${source_type}/scores`, {
      method: "DELETE",
      params: url_id === undefined ? {} : { url_id },
    }),

  // -------------------------------------------------------------- 合并中心（B 端）
  mergeCapabilities: () => request<MergeCapabilities>("/merge/capabilities"),
  mergeQueue: (params: {
    source_type?: SourceType;
    q?: string;
    only_conflicts?: boolean;
    limit?: number;
    offset?: number;
  }) => request<MergeQueuePage>("/merge/queue", { params }),
  mergeSiteDetail: (source_type: SourceType, url_id: number) =>
    request<MergeSiteDetail>(`/merge/${source_type}/${url_id}`, {
      params: { include_rules: false },
    }),
  mergeSiteMasterRules: (source_type: SourceType, url_id: number) =>
    request<MergeSiteMasterRules>(`/merge/${source_type}/${url_id}/master/rules`),
  consolidateMergeSite: (
    source_type: SourceType,
    url_id: number,
    payload: { fields?: string[]; dry_run?: boolean; apply_to_active?: boolean } = {},
  ) =>
    request<ConsolidateSiteOut>(`/merge/${source_type}/${url_id}/consolidate`, {
      method: "POST",
      timeoutMs: 60_000,
      ...json(payload),
    }),
  startBatchConsolidate: (payload: {
    source_type?: SourceType;
    limit?: number;
    fields?: string[];
    dry_run?: boolean;
    apply_to_active?: boolean;
  }) =>
    request<BatchConsolidateAccepted>("/merge/consolidate/batch", {
      method: "POST",
      ...json(payload),
    }),
  batchConsolidateProgress: (task_id: string) =>
    request<AutoMergeProgress>(`/merge/consolidate/${task_id}`),
  mergeCandidateRules: (candidate_id: number) =>
    request<MergeCandidateRules>(`/merge/candidates/${candidate_id}/rules`),
  raceMergeSite: (
    source_type: SourceType,
    url_id: number,
    payload: { keyword?: string; candidate_ids?: number[] } = {},
  ) =>
    request<MergeRaceOut>(`/merge/${source_type}/${url_id}/race`, {
      method: "POST",
      timeoutMs: 180_000,
      ...json(payload),
    }),
  promoteMergeCandidate: (
    source_type: SourceType,
    url_id: number,
    payload: { candidate_id: number; lock?: boolean },
  ) =>
    request<MergeSiteDetail>(`/merge/${source_type}/${url_id}/promote`, {
      method: "POST",
      params: { include_rules: false },
      ...json(payload),
    }),
  safeMergeSite: (
    source_type: SourceType,
    url_id: number,
    payload: {
      base_candidate_id: number;
      donor_candidate_ids?: number[];
      verify?: boolean;
      keyword?: string;
      lock?: boolean;
    },
  ) =>
    request<SafeMergeOut>(`/merge/${source_type}/${url_id}/safe-merge`, {
      method: "POST",
      timeoutMs: 120_000,
      ...json(payload),
    }),
  aiMergeSite: (
    source_type: SourceType,
    url_id: number,
    payload: { keyword?: string; verify?: boolean; lock?: boolean } = {},
  ) =>
    request<AiMergeOut>(`/merge/${source_type}/${url_id}/ai-merge`, {
      method: "POST",
      timeoutMs: 180_000,
      ...json(payload),
    }),
  startAutoMerge: (payload: {
    source_type?: SourceType;
    limit?: number;
    keyword?: string;
    reject_failed?: boolean;
    lock_winners?: boolean;
  }) => request<AutoMergeAccepted>("/merge/auto", { method: "POST", ...json(payload) }),
  autoMergeProgress: (task_id: string) => request<AutoMergeProgress>(`/merge/auto/${task_id}`),
  lockMergeSite: (source_type: SourceType, url_id: number, locked: boolean) =>
    request<{ source_type: SourceType; url_id: number; manual_locked: boolean }>(
      `/merge/${source_type}/${url_id}/lock`,
      { method: "PATCH", ...json({ locked }) },
    ),
  rejectMergeCandidate: (candidate_id: number) =>
    request<MergeCandidate>(`/merge/candidates/${candidate_id}/reject`, { method: "POST" }),

  // -------------------------------------------------------------- 发布中心（B 端）
  publishPreview: (params?: { max_items_per_part?: number; exclude_failed?: boolean }) =>
    request<PublishPreview>("/publish/preview", {
      params: {
        max_items_per_part: params?.max_items_per_part,
        exclude_failed: params?.exclude_failed,
      },
      timeoutMs: 60_000,
    }),
  startPublishSnapshot: (payload: {
    force?: boolean;
    cleanup_legacy?: boolean;
    max_items_per_part?: number;
    exclude_failed?: boolean;
  } = {}) => request<PublishTaskAccepted>("/publish/snapshot", { method: "POST", ...json(payload) }),
  publishTaskProgress: (task_id: string) =>
    request<PublishTaskProgress>(`/publish/tasks/${task_id}`),
};
