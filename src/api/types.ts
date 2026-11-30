export type SourceType = "book" | "rss";

// ---------------------------------------------------------------- 采集源（B 端）

export interface Source {
  id: number;
  url: string;
  source_type: SourceType;
  source_count: number;
  enabled: boolean;
  consecutive_failures: number;
  last_error: string | null;
  last_success_at: string | null;
  increment_start: number | null;
  increment_stop: number | null;
  increment_cursor: number | null;
  last_queried_at: string;
  created_at: string;
  updated_at: string;
}

export type IncrementalCollectMode =
  | "incremental_and_history"
  | "incremental_only"
  | "history_only";

export interface SourceCreatePayload {
  url: string;
  source_type?: SourceType | null;
  increment_start?: number | null;
  increment_stop?: number | null;
}

export interface SourceUpdatePayload {
  enabled?: boolean;
  increment_start?: number | null;
  increment_stop?: number | null;
  reset_increment_cursor?: boolean;
}

export interface SourceCollectAsyncPayload {
  mode?: IncrementalCollectMode;
  history_limit?: number;
  max_new_ids?: number;
  max_consecutive_misses?: number;
}

export interface SourceCollectTaskAccepted {
  task_id: string;
  source_id: number;
  state: "running" | "done" | "error" | "cancelled";
}

export interface SourceCollectTaskProgress {
  task_id: string;
  state: "running" | "done" | "error" | "cancelled";
  total: number;
  done: number;
  failed: number;
  detail: string;
}

export interface SourceSummary {
  total: number;
  enabled: number;
  failing: number;
  total_rules: number;
}

export interface SourcePage {
  items: Source[];
  total: number;
  limit: number;
  offset: number;
  summary?: SourceSummary;
}

export interface CollectReport {
  source_id: number;
  ok: boolean;
  source_count: number;
  error: string | null;
}

// ---------------------------------------------------------------- 候选源池（B 端）

export interface PoolSource {
  source_type: SourceType;
  url_id: number;
  name: string;
  enabled: boolean;
  weight: number;
  is_complete: boolean;
  needs_js: boolean;
  has_explore: boolean;
  fail_count: number;
  /** 主动批量测试的累计次数。 */
  test_count: number;
  test_ok_count: number;
  /** `test_ok_count / test_count`。**候选池的第一排序键**；没测过时为 `null`。 */
  success_rate: number | null;
  /** 最近一次管理端主动测试，成功或失败都会更新。 */
  last_test_at: string;
  last_test_ok: boolean | null;
  /** 最近一次实跑成功。 */
  last_ok_at: string;
  last_error: string;
  manual_locked?: boolean;
  source_url: string;
  domain: string;
}

export interface PoolRules {
  source: PoolSource;
  rules: Record<string, unknown>;
  index_key: string;
  updated_at: string;
}

export interface PoolOptimizeResult {
  status: "ok" | "suggested";
  reason: string;
  before_count: number;
  after_count: number;
  rules: Record<string, unknown>;
}

export interface PoolImportResult {
  imported: number;
  scanned: number;
  enabled: number;
}

export interface PoolDebugStep {
  stage: "search" | "book_info" | "toc" | "content" | string;
  ok: boolean;
  elapsed_ms: number;
  summary: string;
  error: string;
}

export interface PoolDebugResult {
  url_id: number;
  keyword: string;
  ok: boolean;
  steps: PoolDebugStep[];
}

export interface SourceTestAccepted {
  task_id: string;
  queued: number;
}

export interface SourceTestProgress {
  task_id: string;
  state: "running" | "done" | "error" | "cancelled";
  total: number;
  done: number;
  failed: number;
  detail: string;
}

export interface PoolPage {
  items: PoolSource[];
  total: number;
  limit: number;
  offset: number;
  /** 整个分区的汇总，和当前页无关。`proven` 才是池子的真实健康度。 */
  summary: {
    total: number;
    enabled: number;
    complete: number;
    needs_js: number;
    has_explore: number;
    proven: number;
    failing: number;
    last_test_failed_enabled: number;
    last_test_success_disabled: number;
  };
}

export interface ScanReport {
  source_type: SourceType;
  scanned: number;
  complete: number;
  needs_js: number;
  web_view: number;
  has_explore: number;
  enabled: number;
}

// ---------------------------------------------------------------- 账户与凭据

export interface SessionState {
  oidc_enabled: boolean;
  auth_required: boolean;
  admin: boolean;
  reader_public: boolean;
  register_open: boolean;
  authenticated: boolean;
  user_id: number | null;
  username: string | null;
  /** 还没有任何账号、正在用隐式本地身份。前端据此决定要不要引导初始化首个管理员。 */
  local: boolean;
  /** funauth 角色（`admin` / `guest`）。未登录时 `null`。 */
  role: string | null;
}

/** 人员管理列表的一行。 */
export interface ManagedUser {
  user_id: number;
  username: string;
  /** `admin` 或 `guest`。 */
  role: string;
  is_active: boolean;
  /** 是不是当前登录的这个人 —— 自己的角色和状态不允许自己改。 */
  is_self: boolean;
}

export interface AccountSummary {
  users: number;
  register_open: boolean;
  min_password_length: number;
  /** 还没有任何账号，首次运行那条路可走：**不要邀请码**，且不受 register_open 约束。 */
  bootstrap: boolean;
}

/** 设备 token 列表里的一行（`GET /auth/tokens`），不含明文。 */
export interface DeviceToken {
  id: number;
  device_name: string;
  created_at: string;
  last_seen_at: string;
}

/** 签发响应（`POST /auth/tokens`），仅此一次返回明文 `token`。 */
export interface DeviceTokenCreated extends DeviceToken {
  token: string;
}

// ---------------------------------------------------------------- 合并中心（B 端）

export interface MergeQueueSummary {
  total_sites: number;
  conflict_sites: number;
  pending_candidates: number;
  locked_sites: number;
}

export interface MergeQueueItem {
  source_type: SourceType;
  url_id: number;
  name: string;
  domain: string;
  enabled: boolean;
  manual_locked: boolean;
  last_ok_at: string;
  last_test_ok: boolean | null;
  fail_count: number;
  candidate_count: number;
  pending_count: number;
  probed_ok_count: number;
  diff_fields: string[];
  latest_at: string;
}

export interface MergeQueuePage {
  items: MergeQueueItem[];
  total: number;
  limit: number;
  offset: number;
  summary: MergeQueueSummary;
}

export interface MergeCandidate {
  id: number;
  source_type: SourceType;
  url_id: number;
  semantic_md5: string;
  name: string;
  origin_label: string;
  status: "pending" | "promoted" | "merged" | "rejected" | string;
  is_active: boolean;
  is_complete: boolean;
  needs_js: boolean;
  has_explore: boolean;
  quality_score: number;
  probe_ok: boolean | null;
  probe_stage: string;
  probe_elapsed_ms: number;
  probe_summary: string;
  probe_error: string;
  probed_at: string;
  created_at: string;
  is_delta?: boolean;
  rules: Record<string, unknown>;
  field_previews?: Record<string, string>;
  rules_bytes?: number;
  explore_bytes?: number;
}

export interface MergeCandidateRules {
  id: number;
  source_type: SourceType;
  url_id: number;
  semantic_md5: string;
  is_delta?: boolean;
  rules: Record<string, unknown>;
  delta_rules?: Record<string, unknown>;
  rules_bytes: number;
  explore_bytes: number;
}

export interface MergeSiteMaster {
  source_type: SourceType;
  url_id: number;
  consolidated_fields: string[];
  source_count: number;
  master_bytes: number;
  explore_bytes: number;
  updated_at: string;
  field_previews?: Record<string, string>;
}

export interface MergeSiteMasterRules {
  source_type: SourceType;
  url_id: number;
  consolidated_fields: string[];
  master_json: Record<string, unknown>;
  master_bytes: number;
}

export interface FieldConsolidationReport {
  field: string;
  hoisted: boolean;
  cleared_candidates: number;
  detail: string;
}

export interface ConsolidateSiteOut {
  source_type: SourceType;
  url_id: number;
  dry_run: boolean;
  before_candidates: number;
  after_candidates: number;
  eliminated_count: number;
  before_bytes: number;
  after_bytes: number;
  master_bytes: number;
  saved_bytes: number;
  master_fields: string[];
  explore_items: number;
  master_name: string;
  field_reports: FieldConsolidationReport[];
}

export interface BatchConsolidateAccepted {
  task_id: string;
  queued: number;
}

export interface MergeSiteActive {
  source_type: SourceType;
  url_id: number;
  name: string;
  source_url: string;
  domain: string;
  enabled: boolean;
  manual_locked: boolean;
  active_md5: string;
  last_ok_at: string;
  last_test_ok: boolean | null;
  fail_count: number;
}

export interface MergeSiteDetail {
  source: MergeSiteActive;
  master?: MergeSiteMaster | null;
  diff_fields: string[];
  candidates: MergeCandidate[];
}

export interface MergeRaceResult {
  candidate_id: number;
  ok: boolean;
  stage: string;
  stages_passed: number;
  elapsed_ms: number;
  summary: string;
  error: string;
}

export interface MergeRaceOut {
  source_type: SourceType;
  url_id: number;
  keyword: string;
  winner_id: number | null;
  results: MergeRaceResult[];
}

export interface SafeMergeOut {
  ok: boolean;
  promoted: boolean;
  filled_fields: string[];
  merged_candidate_id: number | null;
  probe_summary: string;
  probe_error: string;
  merged_rules: Record<string, unknown>;
}

export interface MergeCapabilities {
  ai_merge_enabled: boolean;
}

export interface AiMergeOut {
  ok: boolean;
  promoted: boolean;
  verified: boolean;
  reason: string;
  merged_candidate_id: number | null;
  probe_stage: string;
  probe_elapsed_ms: number;
  probe_summary: string;
  probe_error: string;
  merged_rules: Record<string, unknown>;
}

export interface AutoMergeAccepted {
  task_id: string;
  queued: number;
}

export interface AutoMergeProgress {
  task_id: string;
  state: "running" | "done" | "error" | "cancelled" | string;
  total: number;
  done: number;
  failed: number;
  detail: string;
}

// ---------------------------------------------------------------- 发布中心（B 端）

export interface PublishBucket {
  key: string;
  source_type: SourceType;
  subpath: string;
  title: string;
  description: string;
  source_count: number;
  part_count: number;
  total_bytes: number;
}

export interface PublishPreview {
  repo: string;
  branch: string;
  dist_dir: string;
  entry_url: string;
  portal_url: string;
  mirrors: Record<string, string>;
  github_configured: boolean;
  total_book_sources: number;
  total_rss_sources: number;
  buckets: PublishBucket[];
}

export interface PublishTaskAccepted {
  task_id: string;
  state: string;
}

export interface PublishTaskProgress {
  task_id: string;
  state: "running" | "done" | "error" | "cancelled" | string;
  total: number;
  done: number;
  failed: number;
  detail: string;
}
