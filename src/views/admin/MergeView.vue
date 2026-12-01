<script setup lang="ts">
/**
 * B 端合并中心（/admin/merge）：
 * 解决采集后的多版本冲突合并难题 —— L0 语义去重队列 + 字段级 Diff 对比 +
 * L1 并发实测赛马 + L2 安全字段补全合并 + 生效锁定与历史回滚。
 */
import {
  CheckmarkCircleOutline,
  CloseCircleOutline,
  CodeSlashOutline,
  FlashOutline,
  GitMergeOutline,
  LockClosedOutline,
  LockOpenOutline,
  RefreshOutline,
  SearchOutline,
  SparklesOutline,
} from "@vicons/ionicons5";
import type { DataTableColumns } from "naive-ui";
import { NButton, NIcon, NSpace, NTag, NText, useMessage } from "naive-ui";
import { computed, h, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";

import { api } from "../../api/client";
import type {
  AiMergeOut,
  AutoMergeProgress,
  ConsolidateSiteOut,
  MergeCandidate,
  MergeQueueItem,
  MergeQueuePage,
  MergeSiteDetail,
  SourceType,
} from "../../api/types";
import { formatTime, fromNow } from "../../utils/display";

const AUTO_TASK_STORAGE_KEY = "funread.merge.autoTaskId";
const CONSOLIDATE_TASK_STORAGE_KEY = "funread.merge.consolidateTaskId";

const CONSOLIDATE_FIELD_OPTIONS = [
  { label: "站名清洗", value: "name" },
  { label: "假冲突归一", value: "metadata" },
  { label: "搜索 URI 归一", value: "search_url" },
  { label: "请求头/UA 归一", value: "header" },
  { label: "发现页统一合并", value: "explore" },
  { label: "去广告正则合并", value: "replace_regex" },
  { label: "共识字段上提", value: "consensus" },
];

const message = useMessage();

const TYPE_OPTIONS = [
  { label: "书源", value: "book" },
  { label: "订阅源", value: "rss" },
];

const sourceType = ref<SourceType>("book");
const onlyConflicts = ref(true);
const keyword = ref("");
const pageNo = ref(1);
const pageSize = ref(20);
const queuePage = ref<MergeQueuePage | null>(null);
const loading = ref(false);
const error = ref("");

// 合并能力 & 批量自动收敛状态
const aiMergeEnabled = ref(false);
const autoLimit = ref(20);
const autoRejectFailed = ref(true);
const autoLockWinners = ref(false);
const autoStarting = ref(false);
const autoProgress = ref<AutoMergeProgress | null>(null);
let autoPollTimer: ReturnType<typeof setTimeout> | null = null;

// 批量主源字段收敛状态
const consolidateLimit = ref(500);
const consolidateFields = ref<string[]>(CONSOLIDATE_FIELD_OPTIONS.map((o) => o.value));
const consolidateStarting = ref(false);
const consolidateProgress = ref<AutoMergeProgress | null>(null);
let consolidatePollTimer: ReturnType<typeof setTimeout> | null = null;

// 合并工作台抽屉状态
const drawerOpen = ref(false);
const detailLoading = ref(false);
const detail = ref<MergeSiteDetail | null>(null);
const raceKeyword = ref("斗破");
const racing = ref(false);
const consolidatingSite = ref(false);
const consolidateSiteResult = ref<ConsolidateSiteOut | null>(null);
const masterJsonExpanded = ref(false);
const masterJsonLoading = ref(false);
const masterJsonText = shallowRef("");
const aiMerging = ref(false);
const aiResult = ref<AiMergeOut | null>(null);
const busyId = ref<number | null>(null);
const locking = ref(false);
const verifyBeforeMerge = ref(true);
const lockOnPromote = ref(true);
const expandedJsonIds = ref<Set<number>>(new Set());
const loadingJsonIds = ref<Set<number>>(new Set());
const candidateJsonCache = shallowRef<Record<number, string>>({});

const autoRunning = computed(() => autoProgress.value?.state === "running");
const autoPercent = computed(() => {
  const prog = autoProgress.value;
  if (!prog) return 0;
  if (prog.total <= 0) return prog.state === "done" ? 100 : 0;
  return Math.min(100, Math.round((prog.done / prog.total) * 100));
});

const consolidateRunning = computed(() => consolidateProgress.value?.state === "running");
const consolidatePercent = computed(() => {
  const prog = consolidateProgress.value;
  if (!prog) return 0;
  if (prog.total <= 0) return prog.state === "done" ? 100 : 0;
  return Math.min(100, Math.round((prog.done / prog.total) * 100));
});

const summary = computed(() => queuePage.value?.summary);
const activeCandidates = computed(() =>
  (detail.value?.candidates ?? []).filter((c) => c.status !== "rejected" && c.status !== "merged"),
);
const mergedCandidates = computed(() =>
  (detail.value?.candidates ?? []).filter((c) => c.status === "merged"),
);
const rejectedCandidates = computed(() =>
  (detail.value?.candidates ?? []).filter((c) => c.status === "rejected"),
);
const diffFieldSet = computed(() => new Set(detail.value?.diff_fields ?? []));
const matrixFields = computed(() => {
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const field of detail.value?.diff_fields ?? []) {
    if (!seen.has(field)) {
      seen.add(field);
      ordered.push(field);
    }
  }
  const masterPreviews = detail.value?.master?.field_previews ?? {};
  for (const field of Object.keys(masterPreviews)) {
    if (!seen.has(field)) {
      seen.add(field);
      ordered.push(field);
    }
  }
  return ordered;
});

let queueLoadVersion = 0;
let mergeDisposed = false;
let consolidatePollErrors = 0;
let autoPollErrors = 0;

async function loadQueue() {
  const version = ++queueLoadVersion;
  loading.value = true;
  error.value = "";
  try {
    const res = await api.mergeQueue({
      source_type: sourceType.value,
      q: keyword.value.trim(),
      only_conflicts: onlyConflicts.value,
      limit: pageSize.value,
      offset: (pageNo.value - 1) * pageSize.value,
    });
    if (version !== queueLoadVersion) return;
    queuePage.value = res;
  } catch (reason) {
    if (version !== queueLoadVersion) return;
    error.value = reason instanceof Error ? reason.message : "加载合并队列失败";
  } finally {
    if (version === queueLoadVersion) loading.value = false;
  }
}

function reloadQueue() {
  pageNo.value = 1;
  void loadQueue();
}

function stopAutoPoll() {
  if (autoPollTimer !== null) {
    clearTimeout(autoPollTimer);
    autoPollTimer = null;
  }
}

function stopConsolidatePoll() {
  if (consolidatePollTimer !== null) {
    clearTimeout(consolidatePollTimer);
    consolidatePollTimer = null;
  }
}

async function pollConsolidateTask(taskId: string) {
  stopConsolidatePoll();
  if (mergeDisposed) return;
  try {
    const prog = await api.batchConsolidateProgress(taskId);
    if (mergeDisposed) return;
    consolidatePollErrors = 0;
    consolidateProgress.value = prog;
    if (prog.state === "running") {
      consolidatePollTimer = setTimeout(() => void pollConsolidateTask(taskId), 1200);
    } else {
      sessionStorage.removeItem(CONSOLIDATE_TASK_STORAGE_KEY);
      await loadQueue();
      if (prog.state === "done") {
        message.success(`批量主源字段收敛完成：${prog.detail || `已处理 ${prog.done} 站`}`);
      } else if (prog.state === "error") {
        message.error(`批量主源字段收敛异常：${prog.detail || "任务中断"}`);
      }
    }
  } catch {
    if (mergeDisposed) return;
    consolidatePollErrors += 1;
    if (consolidatePollErrors <= 3) {
      consolidatePollTimer = setTimeout(
        () => void pollConsolidateTask(taskId),
        1200 * consolidatePollErrors,
      );
      return;
    }
    sessionStorage.removeItem(CONSOLIDATE_TASK_STORAGE_KEY);
    consolidateProgress.value = null;
  }
}

async function startBatchConsolidate() {
  if (consolidateStarting.value || consolidateRunning.value) return;
  if (!consolidateFields.value.length) {
    message.warning("请至少勾选一项要抽取合并的字段");
    return;
  }
  consolidateStarting.value = true;
  try {
    const accepted = await api.startBatchConsolidate({
      source_type: sourceType.value,
      limit: consolidateLimit.value || 500,
      fields: consolidateFields.value,
      dry_run: false,
      apply_to_active: true,
    });
    if (accepted.queued === 0) {
      message.info("当前没有待收敛的多版本冲突站点");
      consolidateProgress.value = null;
      return;
    }
    sessionStorage.setItem(CONSOLIDATE_TASK_STORAGE_KEY, accepted.task_id);
    consolidateProgress.value = {
      task_id: accepted.task_id,
      state: "running",
      total: accepted.queued,
      done: 0,
      failed: 0,
      detail: "正在逐站抽取主源、合并发现页并清理冗余副源…",
    };
    message.info(`已启动 ${accepted.queued} 个冲突站点的后台主源字段收敛`);
    void pollConsolidateTask(accepted.task_id);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "启动批量字段收敛失败");
  } finally {
    consolidateStarting.value = false;
  }
}

async function pollAutoTask(taskId: string) {
  stopAutoPoll();
  if (mergeDisposed) return;
  try {
    const prog = await api.autoMergeProgress(taskId);
    if (mergeDisposed) return;
    autoPollErrors = 0;
    autoProgress.value = prog;
    if (prog.state === "running") {
      autoPollTimer = setTimeout(() => void pollAutoTask(taskId), 1500);
    } else {
      sessionStorage.removeItem(AUTO_TASK_STORAGE_KEY);
      await loadQueue();
      if (prog.state === "done") {
        message.success(`批量自动收敛完成：${prog.detail || `已处理 ${prog.done} 个站点`}`);
      } else if (prog.state === "error") {
        message.error(`批量自动收敛异常：${prog.detail || "任务中断"}`);
      }
    }
  } catch {
    if (mergeDisposed) return;
    autoPollErrors += 1;
    if (autoPollErrors <= 3) {
      autoPollTimer = setTimeout(() => void pollAutoTask(taskId), 1500 * autoPollErrors);
      return;
    }
    sessionStorage.removeItem(AUTO_TASK_STORAGE_KEY);
    autoProgress.value = null;
  }
}

async function startAutoMerge() {
  if (autoStarting.value || autoRunning.value) return;
  autoStarting.value = true;
  try {
    const accepted = await api.startAutoMerge({
      source_type: sourceType.value,
      limit: autoLimit.value || 20,
      keyword: raceKeyword.value.trim() || "斗破",
      reject_failed: autoRejectFailed.value,
      lock_winners: autoLockWinners.value,
    });
    if (accepted.queued === 0) {
      message.info("当前没有待合并冲突站点");
      autoProgress.value = null;
      return;
    }
    sessionStorage.setItem(AUTO_TASK_STORAGE_KEY, accepted.task_id);
    autoProgress.value = {
      task_id: accepted.task_id,
      state: "running",
      total: accepted.queued,
      done: 0,
      failed: 0,
      detail: "正在启动 L1/L2 批量赛马收敛…",
    };
    message.info(`已提交 ${accepted.queued} 个冲突站点进行后台自动收敛`);
    void pollAutoTask(accepted.task_id);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "启动批量自动合并失败");
  } finally {
    autoStarting.value = false;
  }
}

async function loadCapabilities() {
  try {
    const caps = await api.mergeCapabilities();
    aiMergeEnabled.value = Boolean(caps.ai_merge_enabled);
  } catch {
    aiMergeEnabled.value = false;
  }
}

async function openWorkbench(item: MergeQueueItem) {
  drawerOpen.value = true;
  detailLoading.value = true;
  detail.value = null;
  aiResult.value = null;
  consolidateSiteResult.value = null;
  masterJsonExpanded.value = false;
  masterJsonText.value = "";
  expandedJsonIds.value = new Set();
  loadingJsonIds.value = new Set();
  candidateJsonCache.value = {};
  try {
    detail.value = await api.mergeSiteDetail(item.source_type, item.url_id);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "加载站点候选详情失败");
    drawerOpen.value = false;
  } finally {
    detailLoading.value = false;
  }
}

async function runSiteConsolidate() {
  if (!detail.value || consolidatingSite.value) return;
  consolidatingSite.value = true;
  consolidateSiteResult.value = null;
  try {
    const res = await api.consolidateMergeSite(
      detail.value.source.source_type,
      detail.value.source.url_id,
      {
        fields: consolidateFields.value.length ? consolidateFields.value : undefined,
        dry_run: false,
        apply_to_active: true,
      },
    );
    consolidateSiteResult.value = res;
    masterJsonExpanded.value = false;
    masterJsonText.value = "";
    candidateJsonCache.value = {};
    expandedJsonIds.value = new Set();
    const saved = formatBytes(res.saved_bytes) || "0 B";
    message.success(
      `主源抽取完成：候选 ${res.before_candidates} → ${res.after_candidates}（淘汰 ${res.eliminated_count}），释放 ${saved}`,
    );
    await Promise.all([refreshDetail(), loadQueue()]);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "逐字段抽取主源失败");
  } finally {
    consolidatingSite.value = false;
  }
}

async function toggleMasterJson() {
  if (!detail.value) return;
  if (masterJsonExpanded.value) {
    masterJsonExpanded.value = false;
    return;
  }
  if (!masterJsonText.value) {
    masterJsonLoading.value = true;
    try {
      const res = await api.mergeSiteMasterRules(
        detail.value.source.source_type,
        detail.value.source.url_id,
      );
      masterJsonText.value = JSON.stringify(res.master_json, null, 2);
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : "加载主源 JSON 失败");
      return;
    } finally {
      masterJsonLoading.value = false;
    }
  }
  masterJsonExpanded.value = true;
}

async function refreshDetail() {
  if (!detail.value) return;
  detailLoading.value = true;
  try {
    detail.value = await api.mergeSiteDetail(detail.value.source.source_type, detail.value.source.url_id);
  } finally {
    detailLoading.value = false;
  }
}

async function runRace() {
  if (!detail.value || racing.value) return;
  racing.value = true;
  try {
    const res = await api.raceMergeSite(detail.value.source.source_type, detail.value.source.url_id, {
      keyword: raceKeyword.value.trim() || "斗破",
    });
    const passed = res.results.filter((r) => r.ok).length;
    if (res.winner_id) {
      message.success(`赛马完成：${passed}/${res.results.length} 个候选通过，最优候选 #${res.winner_id}`);
    } else {
      message.warning(`赛马完成：${res.results.length} 个候选均未跑通，请查看各步诊断`);
    }
    await Promise.all([refreshDetail(), loadQueue()]);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "候选赛马失败");
  } finally {
    racing.value = false;
  }
}

async function promoteCandidate(cand: MergeCandidate) {
  if (!detail.value || busyId.value !== null) return;
  busyId.value = cand.id;
  try {
    detail.value = await api.promoteMergeCandidate(
      detail.value.source.source_type,
      detail.value.source.url_id,
      { candidate_id: cand.id, lock: lockOnPromote.value },
    );
    message.success(
      `已晋升候选 #${cand.id} 为生效版本${lockOnPromote.value ? "并锁定防覆盖" : ""}（旧版本已自动留痕）`,
    );
    await loadQueue();
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "晋升失败");
  } finally {
    busyId.value = null;
  }
}

async function runSafeMerge(cand: MergeCandidate) {
  if (!detail.value || busyId.value !== null) return;
  busyId.value = cand.id;
  try {
    const res = await api.safeMergeSite(
      detail.value.source.source_type,
      detail.value.source.url_id,
      {
        base_candidate_id: cand.id,
        verify: verifyBeforeMerge.value,
        keyword: raceKeyword.value.trim() || "斗破",
        lock: lockOnPromote.value,
      },
    );
    if (!res.ok) {
      message.error(`L2 合并后实测未通过，已自动放弃晋升：${res.probe_error || "验证失败"}`);
      return;
    }
    const filledText = res.filled_fields.length
      ? `补齐 ${res.filled_fields.join("、")}`
      : "基准版本已完整，无额外缺失字段";
    message.success(`L2 安全合并已晋升（${filledText}）`);
    await Promise.all([refreshDetail(), loadQueue()]);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "安全合并失败");
  } finally {
    busyId.value = null;
  }
}

async function runAiMerge() {
  if (!detail.value || aiMerging.value || !aiMergeEnabled.value) return;
  aiMerging.value = true;
  aiResult.value = null;
  try {
    const res = await api.aiMergeSite(detail.value.source.source_type, detail.value.source.url_id, {
      keyword: raceKeyword.value.trim() || "斗破",
      verify: verifyBeforeMerge.value,
      lock: lockOnPromote.value,
    });
    aiResult.value = res;
    if (res.promoted) {
      message.success(
        res.verified
          ? "L3 AI 诊断合并通过实测门禁并已晋升生效"
          : "L3 AI 诊断合并已晋升生效",
      );
      await Promise.all([refreshDetail(), loadQueue()]);
    } else {
      message.warning(`L3 AI 合并未通过实测验收，已自动拦截：${res.probe_error || "验证失败"}`);
    }
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "L3 AI 诊断合并失败");
  } finally {
    aiMerging.value = false;
  }
}

async function toggleLock(locked: boolean) {
  if (!detail.value || locking.value) return;
  locking.value = true;
  try {
    const res = await api.lockMergeSite(
      detail.value.source.source_type,
      detail.value.source.url_id,
      locked,
    );
    detail.value.source.manual_locked = res.manual_locked;
    message.success(res.manual_locked ? "已锁定当前生效规则，后续采集不再自动覆盖" : "已解除锁定");
    await loadQueue();
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "更新锁定状态失败");
  } finally {
    locking.value = false;
  }
}

async function rejectCandidate(cand: MergeCandidate) {
  if (busyId.value !== null) return;
  busyId.value = cand.id;
  try {
    await api.rejectMergeCandidate(cand.id);
    message.success(`已忽略候选 #${cand.id}`);
    await Promise.all([refreshDetail(), loadQueue()]);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "操作失败");
  } finally {
    busyId.value = null;
  }
}

async function toggleJson(cand: MergeCandidate) {
  const id = cand.id;
  const next = new Set(expandedJsonIds.value);
  if (next.has(id)) {
    next.delete(id);
    expandedJsonIds.value = next;
    return;
  }
  if (!(id in candidateJsonCache.value)) {
    const hasInlineRules = cand.rules && Object.keys(cand.rules).length > 0;
    if (hasInlineRules) {
      candidateJsonCache.value = {
        ...candidateJsonCache.value,
        [id]: JSON.stringify(cand.rules, null, 2),
      };
    } else {
      const loadingNext = new Set(loadingJsonIds.value);
      loadingNext.add(id);
      loadingJsonIds.value = loadingNext;
      try {
        const res = await api.mergeCandidateRules(id);
        candidateJsonCache.value = {
          ...candidateJsonCache.value,
          [id]: JSON.stringify(res.rules, null, 2),
        };
      } catch (reason) {
        message.error(reason instanceof Error ? reason.message : "加载候选 JSON 失败");
        return;
      } finally {
        const doneLoading = new Set(loadingJsonIds.value);
        doneLoading.delete(id);
        loadingJsonIds.value = doneLoading;
      }
    }
  }
  next.add(id);
  expandedJsonIds.value = next;
}

function formatFieldValue(value: unknown): string {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "string") return value.length > 96 ? `${value.slice(0, 96)}…` : value;
  const serialized = JSON.stringify(value);
  return serialized.length > 96 ? `${serialized.slice(0, 96)}…` : serialized;
}

function getFieldPreview(cand: MergeCandidate, field: string): string {
  const pre = cand.field_previews?.[field];
  if (pre !== undefined) {
    if (!pre) return "—";
    return pre.length > 96 ? `${pre.slice(0, 96)}…` : pre;
  }
  return formatFieldValue(cand.rules?.[field]);
}

function getFieldTooltip(cand: MergeCandidate, field: string): string {
  const pre = cand.field_previews?.[field];
  if (pre) return pre;
  return formatFieldValue(cand.rules?.[field]);
}

function getMasterFieldPreview(field: string): string {
  const pre = detail.value?.master?.field_previews?.[field];
  if (!pre) return "";
  return pre.length > 96 ? `${pre.slice(0, 96)}…` : pre;
}

function getMasterFieldTooltip(field: string): string {
  return detail.value?.master?.field_previews?.[field] || "";
}

function hasMasterField(field: string): boolean {
  return Boolean(detail.value?.master?.field_previews?.[field]);
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const columns = computed<DataTableColumns<MergeQueueItem>>(() => [
  {
    title: "ID",
    key: "url_id",
    width: 90,
    render: (row) => h(NText, { code: true }, () => String(row.url_id)),
  },
  {
    title: "站点",
    key: "name",
    minWidth: 180,
    render: (row) =>
      h("div", { class: "site-cell" }, [
        h("strong", {}, row.name || `源 ${row.url_id}`),
        row.domain ? h("span", { class: "site-cell__domain" }, row.domain) : null,
      ]),
  },
  {
    title: "生效状态",
    key: "status",
    width: 170,
    render: (row) =>
      h(NSpace, { size: 4 }, () => [
        h(
          NTag,
          { size: "small", type: row.enabled ? "success" : "default", bordered: false },
          () => (row.enabled ? "已启用" : "已停用"),
        ),
        row.manual_locked
          ? h(NTag, { size: "small", type: "info", bordered: false }, () => "已锁定")
          : null,
        row.last_test_ok === true
          ? h(NTag, { size: "small", type: "success", bordered: false }, () => "实测可用")
          : null,
      ]),
  },
  {
    title: "候选版本",
    key: "candidate_count",
    width: 150,
    render: (row) =>
      h(NSpace, { size: 6, align: "center" }, () => [
        h(NTag, { size: "small", type: row.pending_count > 0 ? "warning" : "default", bordered: false }, () =>
          `待审 ${row.pending_count} / 共 ${row.candidate_count}`,
        ),
        row.probed_ok_count > 0
          ? h(NText, { type: "success", class: "ok-count" }, () => `${row.probed_ok_count} 可用`)
          : null,
      ]),
  },
  {
    title: "冲突核心字段",
    key: "diff_fields",
    minWidth: 220,
    render: (row) =>
      row.diff_fields.length
        ? h(NSpace, { size: 4, wrap: true }, () =>
            row.diff_fields.slice(0, 5).map((field) =>
              h(NTag, { size: "tiny", bordered: false }, () => field),
            ).concat(
              row.diff_fields.length > 5
                ? [h(NText, { depth: 3 }, () => `+${row.diff_fields.length - 5}`)]
                : [],
            ),
          )
        : h(NText, { depth: 3 }, () => "无实质差异"),
  },
  {
    title: "最近入池",
    key: "latest_at",
    width: 120,
    render: (row) =>
      row.latest_at
        ? h("span", { title: formatTime(row.latest_at) }, fromNow(row.latest_at))
        : "—",
  },
  {
    title: "操作",
    key: "actions",
    width: 128,
    render: (row) =>
      h(
        NButton,
        { size: "small", type: "primary", secondary: true, onClick: () => openWorkbench(row) },
        {
          icon: () => h(NIcon, null, () => h(GitMergeOutline)),
          default: () => "对比合并",
        },
      ),
  },
]);

onMounted(() => {
  void loadQueue();
  void loadCapabilities();
  const savedTaskId = sessionStorage.getItem(AUTO_TASK_STORAGE_KEY);
  if (savedTaskId) {
    void pollAutoTask(savedTaskId);
  }
  const savedConsId = sessionStorage.getItem(CONSOLIDATE_TASK_STORAGE_KEY);
  if (savedConsId) {
    void pollConsolidateTask(savedConsId);
  }
});

onBeforeUnmount(() => {
  mergeDisposed = true;
  stopAutoPoll();
  stopConsolidatePoll();
});
</script>

<template>
  <section class="merge-page">
    <header class="head">
      <div>
        <div class="head__title-row">
          <n-icon size="22" color="var(--accent)"><GitMergeOutline /></n-icon>
          <h1 class="head__title">合并中心</h1>
        </div>
        <p class="head__sub">
          L0 语义去重保留同站多版本候选，保护已验证或锁定的生效规则不被覆盖；支持一键批量 L1/L2 自动收敛、字段 Diff 对比与 L3 AI 诊断合并（强制实测门禁）。
        </p>
      </div>
      <n-button size="small" :loading="loading" @click="loadQueue">
        <template #icon><n-icon :component="RefreshOutline" /></template>
        刷新
      </n-button>
    </header>

    <div v-if="summary" class="summary">
      <div class="stat" :class="{ 'stat--warn': summary.conflict_sites > 0 }">
        <span class="stat__value">{{ summary.conflict_sites.toLocaleString() }}</span>
        <span class="stat__label">冲突待合并站点</span>
      </div>
      <div class="stat">
        <span class="stat__value">{{ summary.pending_candidates.toLocaleString() }}</span>
        <span class="stat__label">待处理候选版本</span>
      </div>
      <div class="stat">
        <span class="stat__value">{{ summary.total_sites.toLocaleString() }}</span>
        <span class="stat__label">有候选留痕站点</span>
      </div>
      <div class="stat stat--good">
        <span class="stat__value">{{ summary.locked_sites.toLocaleString() }}</span>
        <span class="stat__label">已锁定防覆盖</span>
      </div>
    </div>

    <div class="filters">
      <n-select
        v-model:value="sourceType"
        :options="TYPE_OPTIONS"
        class="filters__type"
        @update:value="reloadQueue"
      />
      <n-input
        v-model:value="keyword"
        clearable
        placeholder="搜索站点名称或 ID"
        class="filters__query"
        @keyup.enter="reloadQueue"
        @clear="reloadQueue"
      >
        <template #prefix><n-icon :component="SearchOutline" /></template>
      </n-input>
      <n-checkbox v-model:checked="onlyConflicts" @update:checked="reloadQueue">
        仅看多版本冲突站点
      </n-checkbox>
      <n-button size="small" type="primary" @click="reloadQueue">查询</n-button>
    </div>

    <!-- 后台一键批量 L1/L2 自动赛马收敛条 -->
    <div class="auto-bar">
      <div class="auto-bar__controls">
        <span class="auto-bar__label">批量收敛上限</span>
        <n-input-number
          v-model:value="autoLimit"
          size="small"
          :min="1"
          :max="200"
          :disabled="autoRunning"
          class="auto-bar__limit"
        />
        <n-checkbox v-model:checked="autoRejectFailed" :disabled="autoRunning">
          自动忽略赛马失败候选
        </n-checkbox>
        <n-checkbox v-model:checked="autoLockWinners" :disabled="autoRunning">
          胜出后锁定防覆盖
        </n-checkbox>
        <n-button
          size="small"
          type="primary"
          secondary
          :loading="autoStarting || autoRunning"
          :disabled="(summary?.conflict_sites ?? 0) === 0 && !autoRunning"
          @click="startAutoMerge"
        >
          <template #icon><n-icon :component="FlashOutline" /></template>
          {{ autoRunning ? "后台自动收敛中…" : "一键自动赛马收敛" }}
        </n-button>
      </div>
      <div v-if="autoProgress" class="auto-bar__progress">
        <div class="auto-bar__progress-head">
          <span>
            进度 {{ autoProgress.done }} / {{ autoProgress.total }}
            <template v-if="autoProgress.detail"> · {{ autoProgress.detail }}</template>
          </span>
          <n-button
            v-if="!autoRunning"
            size="tiny"
            quaternary
            @click="autoProgress = null"
          >
            关闭
          </n-button>
        </div>
        <n-progress
          type="line"
          :percentage="autoPercent"
          :processing="autoRunning"
          :status="
            autoProgress.state === 'error'
              ? 'error'
              : autoProgress.state === 'done'
                ? 'success'
                : 'default'
          "
          :show-indicator="false"
        />
      </div>
    </div>

    <!-- 后台一键批量主源逐字段抽取合并条 -->
    <div class="auto-bar">
      <div class="auto-bar__controls">
        <span class="auto-bar__label">主源字段收敛</span>
        <n-input-number
          v-model:value="consolidateLimit"
          size="small"
          :min="1"
          :max="10000"
          :step="100"
          :disabled="consolidateRunning"
          class="auto-bar__limit"
        />
        <n-checkbox-group v-model:value="consolidateFields" :disabled="consolidateRunning">
          <n-space :size="10">
            <n-checkbox
              v-for="opt in CONSOLIDATE_FIELD_OPTIONS"
              :key="opt.value"
              :value="opt.value"
              :label="opt.label"
            />
          </n-space>
        </n-checkbox-group>
        <n-button
          size="small"
          type="info"
          secondary
          :loading="consolidateStarting || consolidateRunning"
          :disabled="(summary?.conflict_sites ?? 0) === 0 && !consolidateRunning"
          @click="startBatchConsolidate"
        >
          <template #icon><n-icon :component="GitMergeOutline" /></template>
          {{ consolidateRunning ? "主源抽取收敛中…" : "一键批量主源收敛" }}
        </n-button>
      </div>
      <div v-if="consolidateProgress" class="auto-bar__progress">
        <div class="auto-bar__progress-head">
          <span>
            进度 {{ consolidateProgress.done }} / {{ consolidateProgress.total }}
            <template v-if="consolidateProgress.detail">
              · {{ consolidateProgress.detail }}
            </template>
          </span>
          <n-button
            v-if="!consolidateRunning"
            size="tiny"
            quaternary
            @click="consolidateProgress = null"
          >
            关闭
          </n-button>
        </div>
        <n-progress
          type="line"
          :percentage="consolidatePercent"
          :processing="consolidateRunning"
          :status="
            consolidateProgress.state === 'error'
              ? 'error'
              : consolidateProgress.state === 'done'
                ? 'success'
                : 'default'
          "
          :show-indicator="false"
        />
      </div>
    </div>

    <n-alert v-if="error" type="error" :show-icon="false">{{ error }}</n-alert>

    <div class="table-scroll">
      <n-data-table
        striped
        size="small"
        :columns="columns"
        :data="queuePage?.items ?? []"
        :loading="loading"
        :row-key="(row: MergeQueueItem) => row.url_id"
      >
        <template #empty>
          <n-empty
            :description="
              onlyConflicts
                ? '当前没有待合并的多版本冲突站点（采集或导入同站多份规则后会自动汇聚于此）'
                : '尚无候选版本留痕'
            "
          />
        </template>
      </n-data-table>
    </div>

    <n-pagination
      v-if="queuePage && queuePage.total > pageSize"
      v-model:page="pageNo"
      :item-count="queuePage.total"
      :page-size="pageSize"
      show-size-picker
      :page-sizes="[10, 20, 50, 100]"
      class="pager"
      @update:page="loadQueue"
      @update:page-size="(next: number) => { pageSize = next; reloadQueue(); }"
    />

    <n-drawer v-model:show="drawerOpen" width="min(1240px, 94vw)" placement="right" class="merge-drawer">
      <n-drawer-content
        :title="detail ? `合并工作台 · ${detail.source.name} (#${detail.source.url_id})` : '合并工作台'"
        closable
      >
        <n-spin :show="detailLoading">
          <template v-if="detail">
            <!-- 顶部操作条：锁定 + L1 候选赛马 -->
            <div class="wb-toolbar">
              <div class="wb-toolbar__meta">
                <span>域名：<strong>{{ detail.source.domain || "—" }}</strong></span>
                <n-tag size="small" :type="detail.source.enabled ? 'success' : 'default'" :bordered="false">
                  {{ detail.source.enabled ? "已启用" : "已停用" }}
                </n-tag>
                <n-button
                  size="small"
                  :type="detail.source.manual_locked ? 'info' : 'default'"
                  secondary
                  :loading="locking"
                  @click="toggleLock(!detail.source.manual_locked)"
                >
                  <template #icon>
                    <n-icon>
                      <LockClosedOutline v-if="detail.source.manual_locked" />
                      <LockOpenOutline v-else />
                    </n-icon>
                  </template>
                  {{ detail.source.manual_locked ? "已锁定（防采集覆盖）" : "未锁定" }}
                </n-button>
              </div>
              <div class="wb-toolbar__race">
                <n-input
                  v-if="detail.source.source_type === 'book'"
                  v-model:value="raceKeyword"
                  size="small"
                  placeholder="赛马关键词"
                  class="race-keyword"
                />
                <n-button
                  size="small"
                  type="info"
                  secondary
                  :loading="consolidatingSite"
                  :disabled="activeCandidates.length < 1 || racing"
                  @click="runSiteConsolidate"
                >
                  <template #icon><n-icon :component="GitMergeOutline" /></template>
                  逐字段抽取主源
                </n-button>
                <n-button size="small" type="primary" :loading="racing" @click="runRace">
                  <template #icon><n-icon :component="FlashOutline" /></template>
                  L1 并发赛马测试
                </n-button>
                <n-tooltip trigger="hover">
                  <template #trigger>
                    <n-button
                      size="small"
                      type="primary"
                      secondary
                      :loading="aiMerging"
                      :disabled="!aiMergeEnabled || activeCandidates.length < 2 || racing"
                      @click="runAiMerge"
                    >
                      <template #icon><n-icon :component="SparklesOutline" /></template>
                      L3 AI 诊断合并
                    </n-button>
                  </template>
                  {{
                    aiMergeEnabled
                      ? "结合各候选 L1 探测诊断由模型取长补短合成规则，并通过实测门禁后才晋升"
                      : "尚未在后端 config.toml [llm] 中配置模型服务（api_key / base_url / model）"
                  }}
                </n-tooltip>
              </div>
            </div>

            <div class="wb-options">
              <n-checkbox v-model:checked="verifyBeforeMerge">
                L2 / L3 合并前强制跑实测验收门禁（不通过自动放弃）
              </n-checkbox>
              <n-checkbox v-model:checked="lockOnPromote">
                晋升 / 合并成功后自动锁定防覆盖
              </n-checkbox>
            </div>

            <n-alert
              v-if="aiResult"
              :type="aiResult.promoted ? 'success' : 'warning'"
              closable
              class="ai-alert"
              :title="
                aiResult.promoted
                  ? aiResult.verified
                    ? 'L3 AI 诊断合并已通过实测验收并晋升生效'
                    : 'L3 AI 诊断合并已晋升生效（未开启实测门禁）'
                  : 'L3 AI 合并未通过实测门禁，已自动拦截（线上规则未受影响）'
              "
              @close="aiResult = null"
            >
              <div class="ai-alert__body">
                <div><strong>合并思路：</strong>{{ aiResult.reason }}</div>
                <div v-if="aiResult.probe_summary">
                  <strong>实测结果：</strong>{{ aiResult.probe_summary }}（{{ aiResult.probe_elapsed_ms }} ms）
                </div>
                <div v-if="aiResult.probe_error">
                  <strong>门禁拦截原因：</strong>[{{ aiResult.probe_stage || "verify" }}] {{ aiResult.probe_error }}
                </div>
              </div>
            </n-alert>

            <n-alert
              v-if="consolidateSiteResult"
              type="success"
              closable
              class="ai-alert"
              :title="`主源逐字段收敛完成：候选 ${consolidateSiteResult.before_candidates} → ${consolidateSiteResult.after_candidates}（淘汰 ${consolidateSiteResult.eliminated_count} 条），释放 ${formatBytes(consolidateSiteResult.saved_bytes) || '0 B'}`"
              @close="consolidateSiteResult = null"
            >
              <div class="ai-alert__body">
                <div v-for="rep in consolidateSiteResult.field_reports" :key="rep.field">
                  <strong>{{ rep.field }}：</strong>{{ rep.detail }}
                </div>
              </div>
            </n-alert>

            <!-- 站点主源底图（Master Base）卡片 -->
            <section v-if="detail.master" class="master-card">
              <div class="master-card__head">
                <div class="cand-card__title">
                  <strong>站点主源底图（Master）</strong>
                  <n-tag size="tiny" type="info" :bordered="false">
                    已合并 {{ detail.master.consolidated_fields.length }} 个字段
                  </n-tag>
                  <n-tag size="tiny" :bordered="false">
                    {{ formatBytes(detail.master.master_bytes) }}
                    <template v-if="detail.master.explore_bytes">
                      · 发现 {{ formatBytes(detail.master.explore_bytes) }}
                    </template>
                  </n-tag>
                </div>
                <n-button
                  size="tiny"
                  quaternary
                  :loading="masterJsonLoading"
                  @click="toggleMasterJson"
                >
                  <template #icon><n-icon :component="CodeSlashOutline" /></template>
                  {{ masterJsonExpanded ? "收起主源 JSON" : "查看主源 JSON" }}
                </n-button>
              </div>
              <div class="master-card__fields">
                <n-tag
                  v-for="field in detail.master.consolidated_fields.slice(0, 14)"
                  :key="field"
                  size="tiny"
                  :bordered="false"
                >
                  {{ field }}
                </n-tag>
                <n-text v-if="detail.master.consolidated_fields.length > 14" depth="3">
                  +{{ detail.master.consolidated_fields.length - 14 }}
                </n-text>
              </div>
              <pre v-if="masterJsonExpanded" class="cand-json">{{ masterJsonText }}</pre>
            </section>

            <!-- 字段级 Diff 对比矩阵（首行固定 + 首列字段固定 + 第二列主源固定） -->
            <section v-if="matrixFields.length && activeCandidates.length >= 1" class="diff-box">
              <h3 class="section-title">
                字段对比矩阵（共 {{ matrixFields.length }} 项 · 差异 {{ detail.diff_fields.length }} 项）
              </h3>
              <div class="diff-scroll">
                <table class="diff-table">
                  <thead>
                    <tr>
                      <th class="diff-table__key">字段</th>
                      <th class="diff-table__master">
                        <span>主源（Master）</span>
                        <n-tag
                          v-if="detail.master"
                          size="tiny"
                          type="info"
                          :bordered="false"
                          style="margin-left: 4px"
                        >
                          已固定
                        </n-tag>
                        <n-tag v-else size="tiny" :bordered="false" style="margin-left: 4px">
                          未抽取
                        </n-tag>
                      </th>
                      <th v-for="cand in activeCandidates" :key="cand.id" class="diff-table__cand">
                        #{{ cand.id }}
                        <n-tag v-if="cand.is_active" size="tiny" type="info" :bordered="false">生效</n-tag>
                        <n-tag v-else-if="cand.probe_ok === true" size="tiny" type="success" :bordered="false">通过</n-tag>
                        <n-tag v-if="cand.is_delta" size="tiny" :bordered="false" style="margin-left: 2px">增量</n-tag>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="field in matrixFields" :key="field">
                      <td class="diff-table__key">
                        <div class="diff-key-cell">
                          <code>{{ field }}</code>
                          <n-tag
                            v-if="diffFieldSet.has(field)"
                            size="tiny"
                            type="warning"
                            :bordered="false"
                          >
                            差异
                          </n-tag>
                          <n-tag v-else size="tiny" type="success" :bordered="false">统一</n-tag>
                        </div>
                      </td>
                      <td
                        class="diff-table__master"
                        :title="getMasterFieldTooltip(field)"
                      >
                        <code v-if="hasMasterField(field)" class="diff-val">
                          {{ getMasterFieldPreview(field) }}
                        </code>
                        <span v-else class="diff-muted">
                          {{ detail.master ? "待收敛" : "尚未抽取" }}
                        </span>
                      </td>
                      <td
                        v-for="cand in activeCandidates"
                        :key="`${field}-${cand.id}`"
                        class="diff-table__cand"
                        :title="getFieldTooltip(cand, field)"
                      >
                        <code
                          v-if="getFieldPreview(cand, field) !== '—'"
                          class="diff-val"
                        >{{ getFieldPreview(cand, field) }}</code>
                        <span
                          v-else-if="cand.is_delta && hasMasterField(field)"
                          class="diff-inherit"
                        >↳ 继承主源</span>
                        <span v-else class="diff-muted">—</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <!-- 候选版本卡片 -->
            <section class="cands-section">
              <h3 class="section-title">活跃候选版本（{{ activeCandidates.length }}）</h3>
              <div class="cand-grid">
                <article
                  v-for="cand in activeCandidates"
                  :key="cand.id"
                  class="cand-card"
                  :class="{ 'cand-card--active': cand.is_active }"
                >
                  <div class="cand-card__head">
                    <div class="cand-card__title">
                      <strong>#{{ cand.id }} · {{ cand.name || "未命名" }}</strong>
                      <span class="cand-card__md5">{{ cand.semantic_md5.slice(0, 10) }}</span>
                    </div>
                    <n-space :size="4">
                      <n-tag v-if="cand.is_active" size="tiny" type="info" :bordered="false">当前生效</n-tag>
                      <n-tag v-if="cand.is_delta" size="tiny" type="success" :bordered="false">增量副源</n-tag>
                      <n-tag size="tiny" :bordered="false">{{ cand.origin_label || "collect" }}</n-tag>
                      <n-tag v-if="cand.has_explore" size="tiny" type="info" :bordered="false">可浏览</n-tag>
                      <n-tag v-if="cand.needs_js" size="tiny" type="warning" :bordered="false">需 JS</n-tag>
                      <n-tag v-if="cand.rules_bytes" size="tiny" :bordered="false">
                        {{ formatBytes(cand.rules_bytes) }}
                        <template v-if="cand.explore_bytes">
                          · 发现 {{ formatBytes(cand.explore_bytes) }}
                        </template>
                      </n-tag>
                    </n-space>
                  </div>

                  <div
                    class="probe-strip"
                    :class="
                      cand.probe_ok === true
                        ? 'probe-strip--ok'
                        : cand.probe_ok === false
                          ? 'probe-strip--fail'
                          : ''
                    "
                  >
                    <n-icon v-if="cand.probe_ok === true" color="var(--accent)"><CheckmarkCircleOutline /></n-icon>
                    <n-icon v-else-if="cand.probe_ok === false" color="var(--danger)"><CloseCircleOutline /></n-icon>
                    <span v-if="cand.probe_ok === true">
                      实测通过（{{ cand.probe_elapsed_ms }} ms）· {{ cand.probe_summary || "全链路正常" }}
                    </span>
                    <span v-else-if="cand.probe_ok === false">
                      在 {{ cand.probe_stage || "探测" }} 失败（{{ cand.probe_elapsed_ms }} ms）· {{ cand.probe_error }}
                    </span>
                    <span v-else>尚未实测 · 静态质量分 {{ cand.quality_score }}</span>
                  </div>

                  <div class="cand-card__actions">
                    <n-button
                      size="tiny"
                      type="primary"
                      :disabled="cand.is_active"
                      :loading="busyId === cand.id"
                      @click="promoteCandidate(cand)"
                    >
                      {{ cand.is_active ? "当前生效" : "晋升为生效" }}
                    </n-button>
                    <n-button
                      size="tiny"
                      secondary
                      type="primary"
                      :disabled="activeCandidates.length < 2"
                      :loading="busyId === cand.id"
                      @click="runSafeMerge(cand)"
                    >
                      <template #icon><n-icon :component="SparklesOutline" /></template>
                      L2 补全合并
                    </n-button>
                    <n-button
                      size="tiny"
                      quaternary
                      :loading="loadingJsonIds.has(cand.id)"
                      @click="toggleJson(cand)"
                    >
                      <template #icon><n-icon :component="CodeSlashOutline" /></template>
                      {{ expandedJsonIds.has(cand.id) ? "收起 JSON" : "查看 JSON" }}
                    </n-button>
                    <n-button
                      v-if="!cand.is_active"
                      size="tiny"
                      quaternary
                      type="error"
                      :loading="busyId === cand.id"
                      @click="rejectCandidate(cand)"
                    >
                      忽略
                    </n-button>
                  </div>

                  <pre v-if="expandedJsonIds.has(cand.id)" class="cand-json">{{
                    candidateJsonCache[cand.id] || ""
                  }}</pre>
                </article>
              </div>
            </section>

            <section v-if="mergedCandidates.length" class="rejected-section">
              <h3 class="section-title">已吸收归档副源（{{ mergedCandidates.length }}）</h3>
              <div class="rejected-list">
                <div v-for="cand in mergedCandidates.slice(0, 12)" :key="cand.id" class="rejected-row">
                  <span>#{{ cand.id }} · {{ cand.name || "已吸收" }}（{{ cand.origin_label || "collect" }}）</span>
                  <n-tag size="tiny" type="success" :bordered="false">已并入主源</n-tag>
                </div>
                <n-text v-if="mergedCandidates.length > 12" depth="3" style="font-size: 12px">
                  还有 {{ mergedCandidates.length - 12 }} 条已归档副源已省略展示
                </n-text>
              </div>
            </section>

            <section v-if="rejectedCandidates.length" class="rejected-section">
              <h3 class="section-title">已忽略历史候选（{{ rejectedCandidates.length }}）</h3>
              <div class="rejected-list">
                <div v-for="cand in rejectedCandidates" :key="cand.id" class="rejected-row">
                  <span>#{{ cand.id }} · {{ cand.name }}（{{ cand.origin_label || "collect" }}）</span>
                  <n-button size="tiny" quaternary :loading="busyId === cand.id" @click="promoteCandidate(cand)">
                    恢复并晋升
                  </n-button>
                </div>
              </div>
            </section>
          </template>
        </n-spin>
      </n-drawer-content>
    </n-drawer>
  </section>
</template>

<style scoped>
.merge-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}

.head__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.head__title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}

.head__sub {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  overflow: hidden;
}

.stat {
  min-width: 0;
  padding: 12px 16px;
  border-right: 1px solid var(--border-subtle);
}

.stat:last-child {
  border-right: 0;
}

.stat__value {
  display: block;
  font-size: 20px;
  font-weight: 650;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.stat__label {
  font-size: 12px;
  color: var(--text-muted);
}

.stat--good .stat__value {
  color: var(--accent);
}

.stat--warn .stat__value {
  color: var(--warning);
}

.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.filters__type {
  width: 120px;
}

.filters__query {
  flex: 1 1 220px;
  max-width: 340px;
}

.auto-bar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
}

.auto-bar__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.auto-bar__label {
  font-size: 13px;
  color: var(--text-muted);
}

.auto-bar__limit {
  width: 104px;
}

.auto-bar__progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.auto-bar__progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
}

.ai-alert {
  margin-bottom: 16px;
}

.ai-alert__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}

.site-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.site-cell__domain {
  font-size: 12px;
  color: var(--text-muted);
}

.ok-count {
  font-size: 12px;
}

.pager {
  align-self: flex-end;
}

.wb-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.wb-toolbar__meta,
.wb-toolbar__race {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.race-keyword {
  width: 140px;
}

.wb-options {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin: 12px 0 16px;
}

.section-title {
  margin: 0 0 10px;
  font-size: 14px;
  font-weight: 600;
}

.diff-box {
  margin-bottom: 20px;
}

.diff-scroll {
  position: relative;
  max-width: 100%;
  max-height: 480px;
  overflow: auto;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  background: var(--surface-raised);
}

.diff-table {
  width: max-content;
  min-width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 12px;
}

.diff-table th,
.diff-table td {
  padding: 8px 10px;
  text-align: left;
  vertical-align: top;
  border-bottom: 1px solid var(--border-subtle);
  border-right: 1px solid var(--border-subtle);
  background: var(--surface-raised);
}

.diff-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--surface-sunken);
  white-space: nowrap;
}

.diff-table__key {
  position: sticky;
  left: 0;
  z-index: 3;
  width: 156px;
  min-width: 156px;
  max-width: 156px;
  white-space: nowrap;
  background: var(--surface-sunken) !important;
}

.diff-table thead th.diff-table__key {
  z-index: 6;
}

.diff-table__master {
  position: sticky;
  left: 156px;
  z-index: 3;
  width: 230px;
  min-width: 230px;
  max-width: 230px;
  background: var(--surface-raised) !important;
  box-shadow: 3px 0 8px -3px rgba(0, 0, 0, 0.14);
}

.diff-table thead th.diff-table__master {
  z-index: 6;
  background: var(--surface-sunken) !important;
}

.diff-table__cand {
  min-width: 200px;
  max-width: 260px;
}

.diff-key-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.diff-val {
  word-break: break-all;
}

.diff-inherit {
  font-size: 11px;
  color: var(--accent);
  opacity: 0.85;
  white-space: nowrap;
}

.diff-muted {
  font-size: 11px;
  color: var(--text-muted);
}

.cand-grid {
  display: grid;
  gap: 12px;
}

.cand-card {
  padding: 14px;
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
}

.cand-card--active {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent-soft);
}

.cand-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.cand-card__title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cand-card__md5 {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--text-muted);
}

.probe-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  margin-bottom: 10px;
  font-size: 12px;
  color: var(--text-muted);
  background: var(--surface-sunken);
  border-radius: 6px;
}

.probe-strip--ok {
  color: var(--accent);
  background: var(--accent-soft);
}

.probe-strip--fail {
  color: var(--danger);
}

.cand-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.cand-json {
  max-height: 280px;
  overflow: auto;
  margin: 12px 0 0;
  padding: 10px;
  font-size: 11px;
  line-height: 1.5;
  background: var(--surface-sunken);
  border-radius: 6px;
}

.rejected-section {
  margin-top: 20px;
}

.master-card {
  padding: 12px 14px;
  margin-bottom: 16px;
  background: var(--surface-raised);
  border: 1px solid var(--accent-soft);
  border-radius: 10px;
}

.master-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.master-card__fields {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.rejected-list {
  display: grid;
  gap: 6px;
}

.rejected-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--text-muted);
  background: var(--surface-sunken);
  border-radius: 6px;
}

@media (max-width: 720px) {
  .summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
