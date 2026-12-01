<script setup lang="ts">
/**
 * 采集源管理：统一采用 Naive UI `NDataTable` + 服务端分页/排序/筛选，与候选源池保持一致。
 * 支持普通单 URL 采集源与 `{id}` 自增模板采集源（两阶段：先追增量、再倒序回刷历史）。
 */
import {
  AddOutline,
  CloudUploadOutline,
  EllipsisHorizontalOutline,
  RefreshOutline,
  SearchOutline,
} from "@vicons/ionicons5";
import type { DataTableColumns, DataTableSortState, DropdownOption } from "naive-ui";
import {
  NButton,
  NDropdown,
  NIcon,
  NSpace,
  NSwitch,
  NTag,
  NText,
  NTooltip,
  useDialog,
  useMessage,
} from "naive-ui";
import { computed, h, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { api } from "../../api/client";
import { useMediaQuery } from "../../composables/useMediaQuery";
import type {
  IncrementalCollectMode,
  Source,
  SourceCollectTaskProgress,
  SourceSummary,
  SourceType,
} from "../../api/types";
import { useOperationQueue } from "../../composables/useOperationQueue";
import { formatTime, fromNow, SOURCE_TYPE_LABEL } from "../../utils/display";

interface TemplatePreset {
  label: string;
  url: string;
  source_type: SourceType;
  increment_start: number;
  increment_stop: number;
}

const YCKCEO_PRESETS: TemplatePreset[] = [
  {
    label: "源仓库·书源",
    url: "https://www.yckceo.com/yuedu/shuyuan/json/id/{id}.json",
    source_type: "book",
    increment_start: 0,
    increment_stop: 8193,
  },
  {
    label: "源仓库·书源合集",
    url: "https://www.yckceo.com/yuedu/shuyuans/json/id/{id}.json",
    source_type: "book",
    increment_start: 0,
    increment_stop: 1355,
  },
  {
    label: "源仓库·订阅源",
    url: "https://www.yckceo.com/yuedu/rss/json/id/{id}.json",
    source_type: "rss",
    increment_start: 0,
    increment_stop: 944,
  },
  {
    label: "源仓库·订阅合集",
    url: "https://www.yckceo.com/yuedu/rsss/json/id/{id}.json",
    source_type: "rss",
    increment_start: 0,
    increment_stop: 213,
  },
];

const COLLECT_TASK_STORAGE_KEY = "funread.sources.collectTask";

const message = useMessage();
const dialog = useDialog();

const sourceType = ref<SourceType | null>(null);
const enabledFilter = ref<"true" | "false" | null>(null);
const sourceQuery = ref("");
const sort = ref("id_desc");
const page = ref(1);
const size = ref(20);
const items = ref<Source[]>([]);
const total = ref(0);
const serverSummary = ref<SourceSummary | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
const selectedIds = ref<number[]>([]);

const enabledOptions = [
  { label: "已启用", value: "true" },
  { label: "已停用", value: "false" },
];
const sourceTypeOptions = Object.entries(SOURCE_TYPE_LABEL).map(([value, label]) => ({
  label,
  value,
}));

const summary = computed<SourceSummary>(() => {
  if (serverSummary.value) return serverSummary.value;
  return {
    total: total.value,
    enabled: items.value.filter((s) => s.enabled).length,
    failing: items.value.filter((s) => s.consecutive_failures > 0).length,
    total_rules: items.value.reduce((acc, s) => acc + Math.max(0, s.source_count), 0),
  };
});

function isIncremental(source: Source): boolean {
  return (
    source.url.includes("{id}") &&
    source.increment_start !== null &&
    source.increment_stop !== null
  );
}

function incrementalBadgeText(source: Source): string {
  const start = source.increment_start ?? 0;
  const stop = source.increment_stop ?? 0;
  if (source.increment_cursor === null) {
    return `自增 ${start} ~ ${stop} · 待回刷`;
  }
  if (source.increment_cursor <= start) {
    return `自增 ${start} ~ ${stop} · 历史已完成`;
  }
  return `自增 ${start} ~ ${stop} · 回刷游标 ${source.increment_cursor}`;
}

function sampleHref(source: Source): string {
  if (!source.url.includes("{id}")) return source.url;
  const start = source.increment_start ?? 0;
  const stop = source.increment_stop ?? start + 1;
  return source.url.replace("{id}", String(Math.max(start, stop - 1)));
}

let searchTimer: number | undefined;
let loadVersion = 0;

async function refresh(): Promise<void> {
  const version = ++loadVersion;
  loading.value = true;
  error.value = null;
  try {
    const data = await api.listSources({
      source_type: sourceType.value,
      enabled: enabledFilter.value === null ? null : enabledFilter.value === "true",
      keyword: sourceQuery.value.trim() || null,
      sort: sort.value,
      limit: size.value,
      offset: (page.value - 1) * size.value,
    });
    if (version !== loadVersion) return;
    items.value = data.items;
    total.value = data.total;
    serverSummary.value = data.summary ?? null;
    const currentIds = new Set(data.items.map((source) => source.id));
    selectedIds.value = selectedIds.value.filter((id) => currentIds.has(id));
  } catch (reason) {
    if (version !== loadVersion) return;
    error.value = reason instanceof Error ? reason.message : String(reason);
    items.value = [];
  } finally {
    if (version === loadVersion) loading.value = false;
  }
}

function reload(): void {
  page.value = 1;
  selectedIds.value = [];
  void refresh();
}

function setSize(next: number): void {
  size.value = next;
  page.value = 1;
  void refresh();
}

function setPage(next: number): void {
  page.value = next;
  void refresh();
}

watch([sourceType, enabledFilter], reload);
watch(sourceQuery, () => {
  if (searchTimer !== undefined) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(reload, 240);
});

// --------------------------------------------------------------- 异步采集任务进度条
const collectTask = ref<{
  taskId: string;
  sourceId: number;
  label: string;
  progress: SourceCollectTaskProgress;
} | null>(null);
let collectPollTimer: ReturnType<typeof setTimeout> | null = null;

const collectPercent = computed(() => {
  const prog = collectTask.value?.progress;
  if (!prog) return 0;
  if (prog.state === "done") return 100;
  if (prog.total <= 0) return 0;
  return Math.min(99, Math.round((prog.done / prog.total) * 100));
});

function stopCollectPoll(): void {
  if (collectPollTimer !== null) {
    clearTimeout(collectPollTimer);
    collectPollTimer = null;
  }
}

function saveCollectTask(taskId: string, sourceId: number, label: string): void {
  try {
    sessionStorage.setItem(
      COLLECT_TASK_STORAGE_KEY,
      JSON.stringify({ taskId, sourceId, label }),
    );
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

function clearSavedCollectTask(): void {
  try {
    sessionStorage.removeItem(COLLECT_TASK_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

let collectDisposed = false;
let collectPollErrors = 0;

async function pollCollectTask(taskId: string, sourceId: number, label: string): Promise<void> {
  stopCollectPoll();
  if (collectDisposed) return;
  try {
    const progress = await api.sourceCollectProgress(taskId);
    if (collectDisposed) return;
    collectPollErrors = 0;
    collectTask.value = { taskId, sourceId, label, progress };
    if (progress.state === "running") {
      collectPollTimer = setTimeout(() => void pollCollectTask(taskId, sourceId, label), 900);
      return;
    }
    clearSavedCollectTask();
    if (progress.state === "done") {
      if (progress.failed > 0) {
        message.warning(`${label}：${progress.detail || `采集完成，但有 ${progress.failed} 次异常`}`);
      } else {
        message.success(`${label}：${progress.detail || "采集完成"}`);
      }
      void refresh();
    } else if (progress.state === "error") {
      message.error(`${label}：采集失败，${progress.detail || "未知错误"}`);
      void refresh();
    }
  } catch {
    if (collectDisposed) return;
    collectPollErrors += 1;
    if (collectPollErrors <= 3) {
      collectPollTimer = setTimeout(
        () => void pollCollectTask(taskId, sourceId, label),
        900 * collectPollErrors,
      );
      return;
    }
    clearSavedCollectTask();
    collectTask.value = null;
  }
}

function dismissCollectBanner(): void {
  stopCollectPoll();
  clearSavedCollectTask();
  collectTask.value = null;
}

const isMobile = useMediaQuery("(max-width: 700px)");

onBeforeUnmount(() => {
  collectDisposed = true;
  if (searchTimer !== undefined) window.clearTimeout(searchTimer);
  stopCollectPoll();
});

function sortOrder(key: string): "ascend" | "descend" | false {
  return sort.value === `${key}_asc` ? "ascend" : sort.value === `${key}_desc` ? "descend" : false;
}

function onSorterUpdate(sorter: DataTableSortState | DataTableSortState[] | null): void {
  const active = Array.isArray(sorter) ? sorter[0] : sorter;
  if (!active || !active.order) {
    sort.value = "id_desc";
  } else {
    sort.value = `${String(active.columnKey)}_${active.order === "ascend" ? "asc" : "desc"}`;
  }
  page.value = 1;
  void refresh();
}

const selectedSources = computed(() => {
  const ids = new Set(selectedIds.value);
  return items.value.filter((source) => ids.has(source.id));
});
const allSelected = computed(
  () => items.value.length > 0 && items.value.every((source) => selectedIds.value.includes(source.id)),
);
const partlySelected = computed(
  () => !allSelected.value && items.value.some((source) => selectedIds.value.includes(source.id)),
);

function toggleSelected(id: number, checked: boolean): void {
  const ids = new Set(selectedIds.value);
  if (checked) ids.add(id);
  else ids.delete(id);
  selectedIds.value = [...ids];
}

function toggleAll(checked: boolean): void {
  selectedIds.value = checked ? items.value.map((s) => s.id) : [];
}

// --------------------------------------------------------------- 登记采集源
const showCreate = ref(false);
const creating = ref(false);
const newUrl = ref("");
const newSourceType = ref<SourceType | null>(null);
const newIncrementStart = ref<number | null>(0);
const newIncrementStop = ref<number | null>(1000);
const supported = ref<SourceType[]>([]);

const isCreatingTemplate = computed(() => newUrl.value.includes("{id}"));

function applyPreset(preset: TemplatePreset): void {
  newUrl.value = preset.url;
  newSourceType.value = preset.source_type;
  newIncrementStart.value = preset.increment_start;
  newIncrementStop.value = preset.increment_stop;
}

function resetCreateForm(): void {
  newUrl.value = "";
  newSourceType.value = null;
  newIncrementStart.value = 0;
  newIncrementStop.value = 1000;
}

async function create(): Promise<void> {
  const url = newUrl.value.trim();
  if (!url) {
    message.warning("请填写采集源地址");
    return;
  }
  if (isCreatingTemplate.value) {
    if (
      newIncrementStart.value === null ||
      newIncrementStop.value === null ||
      newIncrementStart.value >= newIncrementStop.value
    ) {
      message.warning("自增模板的起始 ID 必须小于结束 ID");
      return;
    }
  }
  creating.value = true;
  try {
    await api.createSource(
      isCreatingTemplate.value
        ? {
            url,
            source_type: newSourceType.value,
            increment_start: newIncrementStart.value,
            increment_stop: newIncrementStop.value,
          }
        : {
            url,
            source_type: newSourceType.value,
          },
    );
    message.success(
      isCreatingTemplate.value ? "已登记自增模板采集源，点击“采集”即可增量追新并回刷历史" : "已登记",
    );
    showCreate.value = false;
    resetCreateForm();
    await refresh();
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : String(reason));
  } finally {
    creating.value = false;
  }
}

// --------------------------------------------------------------- 编辑自增范围
const showEditRange = ref(false);
const editingSource = ref<Source | null>(null);
const editStart = ref<number | null>(0);
const editStop = ref<number | null>(100);
const editResetCursor = ref(false);
const savingRange = ref(false);

function openEditRange(source: Source): void {
  editingSource.value = source;
  editStart.value = source.increment_start ?? 0;
  editStop.value = source.increment_stop ?? 100;
  editResetCursor.value = false;
  showEditRange.value = true;
}

async function saveEditRange(): Promise<void> {
  const target = editingSource.value;
  if (!target) return;
  if (editStart.value === null || editStop.value === null || editStart.value >= editStop.value) {
    message.warning("起始 ID 必须小于结束 ID");
    return;
  }
  savingRange.value = true;
  try {
    const updated = await api.updateSource(target.id, {
      increment_start: editStart.value,
      increment_stop: editStop.value,
      reset_increment_cursor: editResetCursor.value,
    });
    patchSource(target.id, updated);
    message.success("已更新自增范围");
    showEditRange.value = false;
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : String(reason));
  } finally {
    savingRange.value = false;
  }
}

// --------------------------------------------------------------- 两阶段自增采集弹窗
const showCollectModal = ref(false);
const collectingSource = ref<Source | null>(null);
const collectMode = ref<IncrementalCollectMode>("incremental_and_history");
const collectHistoryLimit = ref<number>(200);
const collectMaxNewIds = ref<number>(500);
const collectMaxMisses = ref<number>(30);
const startingAsyncCollect = ref(false);

function openCollectModal(source: Source): void {
  collectingSource.value = source;
  collectMode.value = "incremental_and_history";
  collectHistoryLimit.value = 200;
  collectMaxNewIds.value = 500;
  collectMaxMisses.value = 30;
  showCollectModal.value = true;
}

async function startIncrementalCollect(): Promise<void> {
  const target = collectingSource.value;
  if (!target) return;
  startingAsyncCollect.value = true;
  try {
    const accepted = await api.startCollectSourceAsync(target.id, {
      mode: collectMode.value,
      history_limit: collectHistoryLimit.value,
      max_new_ids: collectMaxNewIds.value,
      max_consecutive_misses: collectMaxMisses.value,
    });
    const label = sourceLabel(target);
    showCollectModal.value = false;
    saveCollectTask(accepted.task_id, target.id, label);
    collectTask.value = {
      taskId: accepted.task_id,
      sourceId: target.id,
      label,
      progress: {
        task_id: accepted.task_id,
        state: accepted.state,
        total: 1,
        done: 0,
        failed: 0,
        detail: "已启动后台两阶段采集…",
      },
    };
    void pollCollectTask(accepted.task_id, target.id, label);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : String(reason));
  } finally {
    startingAsyncCollect.value = false;
  }
}

type OperationKind = "collect" | "enable" | "disable" | "reset-cursor" | "delete";

const queue = useOperationQueue({
  concurrency: 4,
  onSuccess: (task, detail) => {
    message.success(`${task.resourceLabel}：${task.label}完成${detail ? `，${detail}` : ""}`);
  },
  onError: (task, reason) => {
    message.error(
      `${task.resourceLabel}：${task.label}失败，${reason instanceof Error ? reason.message : String(reason)}`,
    );
  },
  onCancel: (count) => message.info(`已取消 ${count} 个等待操作`),
});

function sourceLabel(source: Source): string {
  try {
    const u = new URL(source.url.replace("{id}", "0"));
    if (source.url.includes("{id}")) {
      const segs = u.pathname.split("/").filter(Boolean);
      const hint = segs.slice(0, 2).join("/");
      return hint ? `${u.hostname}/${hint}` : u.hostname;
    }
    return u.hostname;
  } catch {
    return source.url;
  }
}

function patchSource(id: number, patch: Partial<Source>): void {
  items.value = items.value.map((source) => (source.id === id ? { ...source, ...patch } : source));
}

function hasPending(source: Source, kind: OperationKind): boolean {
  return queue.hasPending(`${kind}:${source.id}`);
}

function isRunningAsyncCollect(source: Source): boolean {
  return (
    collectTask.value?.sourceId === source.id &&
    collectTask.value.progress.state === "running"
  );
}

function onCollectClick(source: Source): void {
  if (isIncremental(source)) {
    openCollectModal(source);
    return;
  }
  queueCollect(source);
}

function queueCollect(source: Source): boolean {
  if (isIncremental(source)) {
    // 批量选中时也走后台两阶段增量+历史回刷，避免阻塞请求
    return queue.enqueue({
      key: `collect:${source.id}`,
      label: "两阶段采集",
      resourceId: source.id,
      resourceLabel: sourceLabel(source),
      run: async () => {
        const accepted = await api.startCollectSourceAsync(source.id, {
          mode: "incremental_and_history",
          history_limit: 200,
          max_new_ids: 500,
          max_consecutive_misses: 30,
        });
        const label = sourceLabel(source);
        saveCollectTask(accepted.task_id, source.id, label);
        void pollCollectTask(accepted.task_id, source.id, label);
        return "已提交后台任务";
      },
    });
  }
  return queue.enqueue({
    key: `collect:${source.id}`,
    label: "采集",
    resourceId: source.id,
    resourceLabel: sourceLabel(source),
    run: async () => {
      const report = await api.collectSource(source.id);
      const now = new Date().toISOString();
      if (!report.ok) {
        patchSource(source.id, {
          last_queried_at: now,
          consecutive_failures: source.consecutive_failures + 1,
          last_error: report.error ?? "采集失败",
        });
        throw new Error(report.error ?? "采集失败");
      }
      patchSource(source.id, {
        source_count: report.source_count,
        last_queried_at: now,
        last_success_at: now,
        consecutive_failures: 0,
        last_error: null,
      });
      return `获取 ${report.source_count} 条源`;
    },
  });
}

function queueToggle(source: Source, enabled: boolean): boolean {
  return queue.enqueue({
    key: `${enabled ? "enable" : "disable"}:${source.id}`,
    label: enabled ? "启用" : "停用",
    resourceId: source.id,
    resourceLabel: sourceLabel(source),
    run: async () => {
      const updated = await api.updateSource(source.id, enabled);
      patchSource(source.id, updated);
      return undefined;
    },
  });
}

function queueResetCursor(source: Source): boolean {
  return queue.enqueue({
    key: `reset-cursor:${source.id}`,
    label: "重置游标与时间",
    resourceId: source.id,
    resourceLabel: sourceLabel(source),
    run: async () => {
      await api.resetSourceCursor(source.id);
      patchSource(source.id, {
        last_queried_at: "2000-01-01T00:00:00",
        consecutive_failures: 0,
        last_error: null,
        increment_cursor: null,
      });
      return undefined;
    },
  });
}

function confirmResetCursor(source: Source): void {
  dialog.warning({
    title: "重置刷新时间与回刷游标",
    content: isIncremental(source)
      ? `确定重置 ${sourceLabel(source)}？已有源数据不会删除，历史回刷游标将重置为从最新上界重新开始。`
      : `确定重置 ${sourceLabel(source)}？已有源数据不会删除，下次管线会重新采集。`,
    positiveText: "重置",
    negativeText: "取消",
    onPositiveClick: () => {
      queueResetCursor(source);
    },
  });
}

function queueRemove(source: Source): boolean {
  return queue.enqueue({
    key: `delete:${source.id}`,
    label: "删除",
    resourceId: source.id,
    resourceLabel: sourceLabel(source),
    run: async () => {
      await api.deleteSource(source.id);
      await refresh();
      return undefined;
    },
  });
}

function confirmRemove(source: Source): void {
  dialog.warning({
    title: "删除采集源",
    content: `确定删除 ${sourceLabel(source)}？已生成的具体书源/RSS 源记录会保留。`,
    positiveText: "删除",
    negativeText: "取消",
    onPositiveClick: () => {
      queueRemove(source);
    },
  });
}

function rowMenuOptionsFor(source: Source): DropdownOption[] {
  const options: DropdownOption[] = [];
  if (isIncremental(source)) {
    options.push({ label: "编辑自增范围", key: "edit-range" });
  }
  options.push(
    { label: isIncremental(source) ? "重置回刷游标" : "重置刷新时间", key: "reset-cursor" },
    { type: "divider", key: "divider" },
    { label: "删除", key: "delete" },
  );
  return options;
}

const bulkMenuOptions: DropdownOption[] = [
  { label: "重置刷新时间", key: "reset-cursor" },
  { type: "divider", key: "divider" },
  { label: "删除", key: "delete" },
];

function onRowMenuSelect(key: string, source: Source): void {
  if (key === "edit-range") openEditRange(source);
  else if (key === "reset-cursor") confirmResetCursor(source);
  else if (key === "delete") confirmRemove(source);
}

function queueSelected(action: OperationKind): void {
  let added = 0;
  for (const source of selectedSources.value) {
    const ok =
      action === "collect"
        ? queueCollect(source)
        : action === "enable"
          ? queueToggle(source, true)
          : action === "disable"
            ? queueToggle(source, false)
            : action === "reset-cursor"
              ? queueResetCursor(source)
              : queueRemove(source);
    added += Number(ok);
  }
  message.info(added ? `已加入 ${added} 个操作` : "所选操作已在队列中");
}

function confirmSelected(action: "reset-cursor" | "delete"): void {
  const title = action === "delete" ? "删除采集源" : "重置刷新时间";
  dialog.warning({
    title,
    content: `确定对选中的 ${selectedSources.value.length} 个采集源执行“${title}”？`,
    positiveText: action === "delete" ? "删除" : "重置",
    negativeText: "取消",
    onPositiveClick: () => queueSelected(action),
  });
}

function onBulkMenuSelect(key: string): void {
  if (key === "reset-cursor" || key === "delete") confirmSelected(key);
}

const columns = computed<DataTableColumns<Source>>(() => [
  { type: "selection", width: 44 },
  {
    title: "ID",
    key: "id",
    width: 72,
    sorter: true,
    sortOrder: sortOrder("id"),
    render: (row) => h(NText, { code: true, class: "source-id" }, () => String(row.id)),
  },
  {
    title: "类型",
    key: "source_type",
    width: 96,
    sorter: true,
    sortOrder: sortOrder("source_type"),
    render: (row) =>
      h(NTag, { size: "small", bordered: false }, () => SOURCE_TYPE_LABEL[row.source_type]),
  },
  {
    title: "采集源地址",
    key: "url",
    minWidth: 300,
    sorter: true,
    sortOrder: sortOrder("url"),
    render: (row) =>
      h("div", { class: "source-url-cell" }, [
        h(
          NButton,
          {
            text: true,
            tag: "a",
            href: sampleHref(row),
            target: "_blank",
            rel: "noopener noreferrer",
            class: "source-link",
            title: row.url,
          },
          () => row.url,
        ),
        ...(isIncremental(row)
          ? [
              h(
                NTag,
                {
                  size: "tiny",
                  bordered: false,
                  type:
                    row.increment_cursor !== null &&
                    row.increment_start !== null &&
                    row.increment_cursor <= row.increment_start
                      ? "success"
                      : "info",
                  class: "incremental-tag",
                },
                () => incrementalBadgeText(row),
              ),
            ]
          : []),
      ]),
  },
  {
    title: "源数量",
    key: "source_count",
    width: 96,
    sorter: true,
    sortOrder: sortOrder("source_count"),
    render: (row) => (row.source_count < 0 ? "-" : row.source_count.toLocaleString()),
  },
  {
    title: "最近采集",
    key: "last_queried_at",
    width: 120,
    sorter: true,
    sortOrder: sortOrder("last_queried_at"),
    render: (row) =>
      h(NTooltip, null, {
        trigger: () => h("span", fromNow(row.last_queried_at)),
        default: () => `最近成功：${formatTime(row.last_success_at)}`,
      }),
  },
  {
    title: "状态",
    key: "consecutive_failures",
    width: 120,
    sorter: true,
    sortOrder: sortOrder("consecutive_failures"),
    render: (row) => {
      if (row.last_error) {
        const isPartial = row.consecutive_failures <= 0;
        return h(NTooltip, null, {
          trigger: () =>
            h(
              NTag,
              { size: "small", type: isPartial ? "warning" : "error" },
              () => (isPartial ? "部分异常" : `失败 ${row.consecutive_failures} 次`),
            ),
          default: () => row.last_error,
        });
      }
      if (row.last_success_at) {
        return h(NTag, { size: "small", type: "success" }, () => "正常");
      }
      return h(NTag, { size: "small" }, () => "待采集");
    },
  },
  {
    title: "启用",
    key: "enabled",
    width: 78,
    sorter: true,
    sortOrder: sortOrder("enabled"),
    render: (row) =>
      h(NSwitch, {
        size: "small",
        value: row.enabled,
        loading: hasPending(row, "enable") || hasPending(row, "disable"),
        "aria-label": `${row.enabled ? "停用" : "启用"} ${sourceLabel(row)}`,
        onUpdateValue: (enabled: boolean) => queueToggle(row, enabled),
      }),
  },
  {
    title: "操作",
    key: "actions",
    width: 116,
    render: (row) =>
      h(NSpace, { size: 4, wrap: false }, () => [
        h(
          NButton,
          {
            size: "tiny",
            loading: hasPending(row, "collect") || isRunningAsyncCollect(row),
            onClick: () => onCollectClick(row),
          },
          () => "采集",
        ),
        h(
          NDropdown,
          {
            trigger: "click",
            options: rowMenuOptionsFor(row),
            onSelect: (key: string) => onRowMenuSelect(key, row),
          },
          {
            default: () =>
              h(
                NButton,
                {
                  size: "tiny",
                  quaternary: true,
                  circle: true,
                  "aria-label": `${sourceLabel(row)} 更多操作`,
                },
                { icon: () => h(NIcon, null, () => h(EllipsisHorizontalOutline)) },
              ),
          },
        ),
      ]),
  },
]);

function rowClassName(row: Source): string {
  return row.consecutive_failures > 0 ? "row-failing" : "";
}

onMounted(async () => {
  void refresh();
  try {
    supported.value = await api.supportedSourceTypes();
  } catch {
    // The type hint is secondary; list management remains available.
  }
  try {
    const raw = sessionStorage.getItem(COLLECT_TASK_STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as { taskId: string; sourceId: number; label: string };
      if (saved.taskId) {
        void pollCollectTask(saved.taskId, saved.sourceId, saved.label || `#${saved.sourceId}`);
      }
    }
  } catch {
    // Ignore invalid stored state.
  }
});
</script>

<template>
  <section class="page">
    <n-space align="center" justify="space-between" class="head" :wrap="true">
      <div class="head__left">
        <n-space align="center" :size="8">
          <n-icon size="22" color="var(--accent)"><CloudUploadOutline /></n-icon>
          <n-h2 class="title">采集源</n-h2>
        </n-space>
        <p class="head__sub">
          管理书源与订阅源列表 URL 及 `{id}` 自增模板仓库，支持先追增量、再倒序回刷历史。
        </p>
      </div>
      <n-space>
        <n-button size="small" :loading="loading" @click="refresh">
          <template #icon><n-icon><RefreshOutline /></n-icon></template>
          刷新
        </n-button>
        <n-button size="small" type="primary" @click="showCreate = true">
          <template #icon><n-icon><AddOutline /></n-icon></template>
          登记采集源
        </n-button>
      </n-space>
    </n-space>

    <!-- 概览统计条，与候选源池统一视觉语言 -->
    <div class="summary mb">
      <div class="stat">
        <span class="stat__value">{{ summary.total.toLocaleString() }}</span>
        <span class="stat__label">采集源总数</span>
      </div>
      <div class="stat stat--good">
        <span class="stat__value">{{ summary.enabled.toLocaleString() }}</span>
        <span class="stat__label">已启用</span>
      </div>
      <div class="stat" :class="{ 'stat--bad': summary.failing > 0 }">
        <span class="stat__value">{{ summary.failing.toLocaleString() }}</span>
        <span class="stat__label">存在失败</span>
      </div>
      <div class="stat">
        <span class="stat__value">{{ summary.total_rules.toLocaleString() }}</span>
        <span class="stat__label">累计规则数</span>
      </div>
    </div>

    <!-- 后台两阶段采集实时进度条 -->
    <div v-if="collectTask" class="collect-banner mb">
      <div class="collect-banner__head">
        <n-space align="center" :size="8">
          <n-tag
            size="small"
            :type="
              collectTask.progress.state === 'done'
                ? collectTask.progress.failed > 0
                  ? 'warning'
                  : 'success'
                : collectTask.progress.state === 'error'
                  ? 'error'
                  : 'info'
            "
          >
            {{
              collectTask.progress.state === "running"
                ? "采集中"
                : collectTask.progress.state === "done"
                  ? collectTask.progress.failed > 0
                    ? `部分异常（${collectTask.progress.failed}）`
                    : "采集完成"
                  : "采集异常中止"
            }}
          </n-tag>
          <n-text strong>{{ collectTask.label }}</n-text>
        </n-space>
        <n-button
          v-if="collectTask.progress.state !== 'running'"
          size="tiny"
          quaternary
          @click="dismissCollectBanner"
        >
          关闭
        </n-button>
      </div>
      <n-progress
        type="line"
        :percentage="collectPercent"
        :processing="collectTask.progress.state === 'running'"
        :status="
          collectTask.progress.state === 'error'
            ? 'error'
            : collectTask.progress.state === 'done'
              ? 'success'
              : 'default'
        "
        :height="8"
      />
      <n-text depth="3" class="collect-banner__detail">
        {{ collectTask.progress.detail || "正在执行采集任务…" }}
      </n-text>
    </div>

    <div class="filter-row mb">
      <n-input v-model:value="sourceQuery" clearable placeholder="搜索采集地址" class="query-filter">
        <template #prefix><n-icon><SearchOutline /></n-icon></template>
      </n-input>
      <n-select
        v-model:value="sourceType"
        :options="sourceTypeOptions"
        clearable
        placeholder="全部类型"
        class="type-filter"
      />
      <n-select
        v-model:value="enabledFilter"
        :options="enabledOptions"
        clearable
        placeholder="全部状态"
        class="status-filter"
      />
      <n-text depth="3" class="filter-count">{{ items.length }} / {{ total }} 个</n-text>
    </div>

    <n-alert v-if="error" type="error" class="mb">{{ error }}</n-alert>

    <div
      v-if="selectedSources.length > 0 || queue.runningCount.value + queue.queuedCount.value > 0"
      class="operation-bar"
    >
      <n-space v-if="selectedSources.length > 0" align="center" :size="8" wrap>
        <n-text>已选 {{ selectedSources.length }} 个</n-text>
        <n-button size="tiny" @click="queueSelected('collect')">采集</n-button>
        <n-button size="tiny" @click="queueSelected('enable')">启用</n-button>
        <n-button size="tiny" @click="queueSelected('disable')">停用</n-button>
        <n-dropdown trigger="click" :options="bulkMenuOptions" @select="onBulkMenuSelect">
          <n-button size="tiny">
            更多
            <template #icon><n-icon><EllipsisHorizontalOutline /></n-icon></template>
          </n-button>
        </n-dropdown>
      </n-space>
      <n-space
        v-if="queue.runningCount.value + queue.queuedCount.value > 0"
        align="center"
        :size="8"
        class="queue-status"
      >
        <n-text depth="3" role="status" aria-live="polite">
          执行中 {{ queue.runningCount.value }}，等待 {{ queue.queuedCount.value }}
        </n-text>
        <n-button
          size="tiny"
          :disabled="queue.queuedCount.value === 0"
          aria-label="取消所有等待中的操作"
          @click="queue.cancelQueued"
        >
          取消
        </n-button>
      </n-space>
    </div>

    <div v-if="!isMobile" class="table-scroll">
      <n-data-table
        remote
        striped
        size="small"
        :loading="loading"
        :columns="columns"
        :data="items"
        :row-key="(row: Source) => row.id"
        :checked-row-keys="selectedIds"
        :row-class-name="rowClassName"
        class="source-table"
        @update:checked-row-keys="(keys: Array<string | number>) => (selectedIds = keys.map(Number))"
        @update:sorter="onSorterUpdate"
      >
        <template #empty>
          <n-empty :description="summary.total ? '没有匹配的采集源' : '还没有采集源'" class="empty">
            <template #extra>
              <n-button v-if="!summary.total" size="small" @click="showCreate = true">登记第一个</n-button>
            </template>
          </n-empty>
        </template>
      </n-data-table>
    </div>

    <div v-else-if="!loading && items.length" class="mobile-source-list">
      <n-checkbox :checked="allSelected" :indeterminate="partlySelected" @update:checked="toggleAll">
        选择当前页
      </n-checkbox>
      <article v-for="source in items" :key="source.id" class="mobile-source">
        <div class="mobile-source__head">
          <n-checkbox
            :checked="selectedIds.includes(source.id)"
            :aria-label="`选择 ${sourceLabel(source)}`"
            @update:checked="(checked: boolean) => toggleSelected(source.id, checked)"
          />
          <span class="mobile-source__name">{{ sourceLabel(source) }}</span>
          <n-tag size="small" :bordered="false">{{ SOURCE_TYPE_LABEL[source.source_type] }}</n-tag>
        </div>
        <a class="mobile-source__url" :href="sampleHref(source)" target="_blank" rel="noopener noreferrer">
          {{ source.url }}
        </a>
        <div v-if="isIncremental(source)" class="mobile-source__meta">
          <n-tag size="tiny" type="info" :bordered="false">{{ incrementalBadgeText(source) }}</n-tag>
        </div>
        <div class="mobile-source__meta">
          <span>{{ source.source_count < 0 ? "待采集" : `${source.source_count.toLocaleString()} 条规则` }}</span>
          <span>{{ fromNow(source.last_queried_at) }}</span>
          <n-tag v-if="source.last_error" size="small" type="error">失败 {{ source.consecutive_failures }} 次</n-tag>
        </div>
        <div class="mobile-source__actions">
          <n-switch
            size="small"
            :value="source.enabled"
            :loading="hasPending(source, 'enable') || hasPending(source, 'disable')"
            :aria-label="`${source.enabled ? '停用' : '启用'} ${sourceLabel(source)}`"
            @update:value="(enabled: boolean) => queueToggle(source, enabled)"
          />
          <span class="mobile-source__spacer" />
          <n-button
            size="small"
            :loading="hasPending(source, 'collect') || isRunningAsyncCollect(source)"
            @click="onCollectClick(source)"
          >
            采集
          </n-button>
          <n-dropdown
            trigger="click"
            :options="rowMenuOptionsFor(source)"
            @select="(key: string) => onRowMenuSelect(key, source)"
          >
            <n-button size="small" quaternary circle :aria-label="`${sourceLabel(source)} 更多操作`">
              <template #icon><n-icon><EllipsisHorizontalOutline /></n-icon></template>
            </n-button>
          </n-dropdown>
        </div>
      </article>
    </div>

    <n-pagination
      v-if="total > size"
      class="pager"
      :page="page"
      :page-size="size"
      :item-count="total"
      show-quick-jumper
      show-size-picker
      :page-sizes="[10, 20, 50, 100]"
      @update:page="setPage"
      @update:page-size="setSize"
    />

    <!-- 登记采集源弹窗（支持单 URL 与 {id} 自增模板预设） -->
    <n-modal v-model:show="showCreate" preset="card" title="登记采集源" class="create-modal">
      <div class="preset-bar">
        <n-text depth="3" class="preset-label">快速填充源仓库自增模板：</n-text>
        <n-space :size="6" wrap>
          <n-button
            v-for="preset in YCKCEO_PRESETS"
            :key="preset.url"
            size="tiny"
            secondary
            @click="applyPreset(preset)"
          >
            {{ preset.label }}
          </n-button>
        </n-space>
      </div>

      <n-form-item label="采集源地址（支持 {id} 自增模板）" :show-feedback="false" class="modal-field">
        <n-input
          v-model:value.trim="newUrl"
          placeholder="https://example.com/sources.json 或 .../id/{id}.json"
          @keyup.enter="create"
        />
      </n-form-item>

      <div v-if="isCreatingTemplate" class="template-fields">
        <n-form-item label="源类型" :show-feedback="false" class="modal-field">
          <n-select
            v-model:value="newSourceType"
            :options="sourceTypeOptions"
            clearable
            placeholder="推荐显式指定（留空将自动探测样本）"
          />
        </n-form-item>
        <div class="range-grid">
          <n-form-item label="起始 ID（含）" :show-feedback="false">
            <n-input-number v-model:value="newIncrementStart" :min="0" :precision="0" class="full-w" />
          </n-form-item>
          <n-form-item label="结束 ID（不含，增量起点）" :show-feedback="false">
            <n-input-number v-model:value="newIncrementStop" :min="1" :precision="0" class="full-w" />
          </n-form-item>
        </div>
        <n-text depth="3" class="hint">
          两阶段策略：先从结束 ID 追新、再倒序回刷历史（支持断点续刷）。针对源仓库（yckceo.com）会自动从列表页发现真实存活 ID，跳过已删空洞并启用防限流温和限速。
        </n-text>
      </div>

      <n-text v-else depth="3" class="hint">
        普通单 URL 会按内容自动识别类型。当前支持：{{
          supported.map((type) => SOURCE_TYPE_LABEL[type]).join("、") || "加载中…"
        }}
      </n-text>

      <template #footer>
        <n-space justify="end">
          <n-button size="small" @click="showCreate = false">取消</n-button>
          <n-button size="small" type="primary" :loading="creating" @click="create">登记</n-button>
        </n-space>
      </template>
    </n-modal>

    <!-- 编辑自增范围弹窗 -->
    <n-modal v-model:show="showEditRange" preset="card" title="编辑自增范围" class="create-modal">
      <n-text v-if="editingSource" depth="3" class="modal-sub">
        {{ editingSource.url }}
      </n-text>
      <div class="range-grid">
        <n-form-item label="起始 ID（含）" :show-feedback="false">
          <n-input-number v-model:value="editStart" :min="0" :precision="0" class="full-w" />
        </n-form-item>
        <n-form-item label="结束 ID（不含）" :show-feedback="false">
          <n-input-number v-model:value="editStop" :min="1" :precision="0" class="full-w" />
        </n-form-item>
      </div>
      <div class="modal-check">
        <n-checkbox v-model:checked="editResetCursor">
          同时重置历史回刷游标（下次从最新结束 ID 重新倒序回刷）
        </n-checkbox>
      </div>
      <template #footer>
        <n-space justify="end">
          <n-button size="small" @click="showEditRange = false">取消</n-button>
          <n-button size="small" type="primary" :loading="savingRange" @click="saveEditRange">
            保存
          </n-button>
        </n-space>
      </template>
    </n-modal>

    <!-- 自增模板两阶段采集参数弹窗 -->
    <n-modal
      v-model:show="showCollectModal"
      preset="card"
      title="两阶段采集（增量优先 + 历史回刷）"
      class="create-modal"
    >
      <template v-if="collectingSource">
        <n-text depth="3" class="modal-sub">{{ collectingSource.url }}</n-text>
        <div class="mb-sm">
          <n-tag size="small" type="info" :bordered="false">
            {{ incrementalBadgeText(collectingSource) }}
          </n-tag>
        </div>

        <n-form-item label="采集模式" :show-feedback="false" class="modal-field">
          <n-radio-group v-model:value="collectMode">
            <n-space vertical :size="6">
              <n-radio value="incremental_and_history">
                先追增量 + 倒序回刷历史（推荐）
              </n-radio>
              <n-radio value="incremental_only">
                仅追增量（从当前上界向上探测最新 ID）
              </n-radio>
              <n-radio value="history_only">
                仅回刷历史（从当前游标倒序向起始 ID 回补）
              </n-radio>
            </n-space>
          </n-radio-group>
        </n-form-item>

        <div class="range-grid modal-field">
          <n-form-item
            v-if="collectMode !== 'incremental_only'"
            label="单次回刷 ID 数量（0=全部）"
            :show-feedback="false"
          >
            <n-input-number
              v-model:value="collectHistoryLimit"
              :min="0"
              :max="50000"
              :step="100"
              :precision="0"
              class="full-w"
            />
          </n-form-item>
          <n-form-item
            v-if="collectMode !== 'history_only'"
            label="连续空洞早停阈值"
            :show-feedback="false"
          >
            <n-input-number
              v-model:value="collectMaxMisses"
              :min="1"
              :max="500"
              :step="10"
              :precision="0"
              class="full-w"
            />
          </n-form-item>
        </div>

        <n-form-item
          v-if="collectMode !== 'history_only'"
          label="增量探测最大步数"
          :show-feedback="false"
          class="modal-field"
        >
          <n-input-number
            v-model:value="collectMaxNewIds"
            :min="1"
            :max="5000"
            :step="100"
            :precision="0"
            class="full-w"
          />
        </n-form-item>
      </template>

      <template #footer>
        <n-space justify="end">
          <n-button size="small" @click="showCollectModal = false">取消</n-button>
          <n-button
            size="small"
            type="primary"
            :loading="startingAsyncCollect"
            @click="startIncrementalCollect"
          >
            开始后台采集
          </n-button>
        </n-space>
      </template>
    </n-modal>
  </section>
</template>

<style scoped>
.page {
  width: 100%;
}

.head,
.mb {
  margin-bottom: 16px;
}

.mb-sm {
  margin-bottom: 10px;
}

.head__left {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.head__sub {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
}

.title {
  margin: 0;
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

.stat--bad .stat__value {
  color: var(--danger);
}

.collect-banner {
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
}

.collect-banner__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.collect-banner__detail {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.type-filter {
  width: 140px;
}

.status-filter {
  width: 130px;
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.query-filter {
  flex: 1 1 230px;
  max-width: 420px;
}

.filter-count {
  margin-left: auto;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.operation-bar {
  min-height: 44px;
  margin-bottom: 12px;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  background: var(--accent-soft);
}

.queue-status {
  flex: none;
  font-variant-numeric: tabular-nums;
}

.source-table {
  min-width: 980px;
}

.source-table :deep(tr.row-failing td:first-child) {
  box-shadow: inset 3px 0 0 var(--danger);
}

.source-url-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
}

.incremental-tag {
  font-variant-numeric: tabular-nums;
}

:deep(.source-id) {
  font-size: 11px;
}

:deep(.source-link) {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.empty {
  padding: 36px 0;
}

.pager {
  margin-top: 20px;
  justify-content: flex-end;
}

.create-modal {
  width: min(560px, calc(100vw - 32px));
}

.preset-bar {
  display: grid;
  gap: 6px;
  margin-bottom: 14px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
}

.preset-label {
  font-size: 12px;
}

.modal-field {
  margin-bottom: 12px;
}

.modal-sub {
  display: block;
  margin-bottom: 10px;
  font-size: 12px;
  word-break: break-all;
}

.modal-check {
  margin-top: 12px;
}

.template-fields {
  margin-top: 4px;
}

.range-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.full-w {
  width: 100%;
}

.hint {
  display: block;
  margin-top: 8px;
  font-size: 12px;
}

.mobile-source-list {
  display: none;
}

@media (max-width: 700px) {
  .summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .stat:nth-child(2) {
    border-right: 0;
  }
  .stat:nth-child(-n + 2) {
    border-bottom: 1px solid var(--border-subtle);
  }
  .table-scroll {
    display: none;
  }
  .mobile-source-list {
    display: grid;
    gap: 10px;
  }
  .mobile-source {
    display: grid;
    gap: 10px;
    padding: 14px;
    background: var(--surface-raised);
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
  }
  .mobile-source__head,
  .mobile-source__meta,
  .mobile-source__actions {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  .mobile-source__name {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mobile-source__url {
    overflow-wrap: anywhere;
    color: var(--accent-secondary);
    font-size: 13px;
    line-height: 1.45;
  }
  .mobile-source__meta {
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--text-muted);
  }
  .mobile-source__actions {
    padding-top: 8px;
    border-top: 1px solid var(--border-subtle);
  }
  .mobile-source__spacer {
    flex: 1;
  }
  .type-filter,
  .status-filter {
    flex: 1 1 calc(50% - 6px);
    width: auto;
  }
  .query-filter {
    flex-basis: 100%;
    max-width: none;
  }
  .filter-count {
    margin-left: 0;
  }
  .range-grid {
    grid-template-columns: 1fr;
  }
}
</style>
