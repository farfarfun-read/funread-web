<script setup lang="ts">
/**
 * B 端静态订阅发布中心（/admin/publish）：
 * 将治理好的源池按质量分桶切片发布到 GitHub（如 farfarfun-read/funread-cache），
 * 生成永久固定入口 entry.json 与双端兼容 HTML 导入页，供 funread-app 与开源「阅读」(Legado) 长期订阅。
 */
import {
  CopyOutline,
  OpenOutline,
  RefreshOutline,
  RocketOutline,
} from "@vicons/ionicons5";
import { useMessage } from "naive-ui";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { api } from "../../api/client";
import type { PublishPreview, PublishTaskProgress } from "../../api/types";

const TASK_STORAGE_KEY = "funread.publish.taskId";

const message = useMessage();

const preview = ref<PublishPreview | null>(null);
const loading = ref(false);
const error = ref("");

const qrTarget = ref<"raw" | "funread" | "legado">("raw");
const maxItemsPerPart = ref(1000);
const excludeFailed = ref(true);
const forcePublish = ref(false);
const cleanupLegacy = ref(false);
const starting = ref(false);
const progress = ref<PublishTaskProgress | null>(null);
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let disposed = false;
let pollErrors = 0;

const running = computed(() => progress.value?.state === "running");
const percent = computed(() => {
  const prog = progress.value;
  if (!prog) return 0;
  if (prog.total <= 0) return prog.state === "done" ? 100 : 0;
  return Math.min(100, Math.round((prog.done / prog.total) * 100));
});

const qrValue = computed(() => {
  const url = preview.value?.entry_url || "";
  if (!url) return "";
  if (qrTarget.value === "funread") {
    return `funread://import/rssSource?src=${encodeURIComponent(url)}`;
  }
  if (qrTarget.value === "legado") {
    return `legado://import/rssSource?src=${encodeURIComponent(url)}`;
  }
  return url;
});

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[idx]}`;
}

async function copyText(text: string, label = "链接") {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    message.success(`已复制${label}`);
  } catch {
    message.warning("浏览器禁止自动复制，请手动选择复制");
  }
}

async function loadPreview() {
  loading.value = true;
  error.value = "";
  try {
    preview.value = await api.publishPreview({
      max_items_per_part: maxItemsPerPart.value || 1000,
      exclude_failed: excludeFailed.value,
    });
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "加载发布预览失败";
  } finally {
    loading.value = false;
  }
}

function stopPoll() {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

async function pollTask(taskId: string) {
  stopPoll();
  if (disposed) return;
  try {
    const prog = await api.publishTaskProgress(taskId);
    if (disposed) return;
    pollErrors = 0;
    progress.value = prog;
    if (prog.state === "running") {
      pollTimer = setTimeout(() => void pollTask(taskId), 1500);
    } else {
      sessionStorage.removeItem(TASK_STORAGE_KEY);
      await loadPreview();
      if (prog.state === "done") {
        message.success(`快照发布完成：${prog.detail || "已推送到 GitHub"}`);
      } else if (prog.state === "error") {
        message.error(`快照发布失败：${prog.detail || "任务异常中断"}`);
      }
    }
  } catch {
    if (disposed) return;
    pollErrors += 1;
    if (pollErrors <= 3) {
      pollTimer = setTimeout(() => void pollTask(taskId), 1500 * pollErrors);
      return;
    }
    sessionStorage.removeItem(TASK_STORAGE_KEY);
    progress.value = null;
  }
}

async function startPublish() {
  if (starting.value || running.value) return;
  starting.value = true;
  try {
    const accepted = await api.startPublishSnapshot({
      force: forcePublish.value,
      cleanup_legacy: cleanupLegacy.value,
      max_items_per_part: maxItemsPerPart.value || 1000,
      exclude_failed: excludeFailed.value,
    });
    pollErrors = 0;
    sessionStorage.setItem(TASK_STORAGE_KEY, accepted.task_id);
    progress.value = {
      task_id: accepted.task_id,
      state: "running",
      total: 1,
      done: 0,
      failed: 0,
      detail: "已提交发布任务，正在构建源池快照…",
    };
    message.info("已启动 GitHub 增量快照发布任务");
    void pollTask(accepted.task_id);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "启动发布任务失败");
  } finally {
    starting.value = false;
  }
}

onMounted(() => {
  void loadPreview();
  const savedTaskId = sessionStorage.getItem(TASK_STORAGE_KEY);
  if (savedTaskId) {
    void pollTask(savedTaskId);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  stopPoll();
});
</script>

<template>
  <section class="publish-page">
    <header class="head">
      <div>
        <div class="head__title-row">
          <n-icon size="22" color="var(--accent)"><RocketOutline /></n-icon>
          <h1 class="head__title">发布中心</h1>
        </div>
        <p class="head__sub">
          将 B 端治理后的源池按质量分桶增量发布到 GitHub，产出永久不变的订阅源主入口与双端兼容 HTML 导入页，直接服务 FunRead App 与开源「阅读」(Legado)。
        </p>
      </div>
      <n-button size="small" :loading="loading" @click="loadPreview">
        <template #icon><n-icon :component="RefreshOutline" /></template>
        刷新预览
      </n-button>
    </header>

    <n-alert v-if="error" type="error" :show-icon="false">{{ error }}</n-alert>

    <n-spin :show="loading && !preview">
      <template v-if="preview">
        <!-- 永久主订阅入口 + 手机扫码卡片 -->
        <section class="entry-card">
          <div class="entry-card__main">
            <div class="entry-card__head">
              <h2>永久主订阅源入口（一次订阅 · 支持自更新）</h2>
              <n-tag size="small" :type="preview.github_configured ? 'success' : 'warning'" :bordered="false">
                {{ preview.github_configured ? `已配置 ${preview.repo}@${preview.branch}` : "尚未配置 GitHub Token" }}
              </n-tag>
            </div>
            <p class="entry-card__desc">
              该地址对应的 <code>sourceUrl</code> 永久锁定不变；后续源池更新或新增频道后，用户在 App 内下拉刷新即可看到最新分片，并在页内一键原地升级订阅源本身。
            </p>
            <div class="entry-url-box">
              <code>{{ preview.entry_url }}</code>
              <n-space :size="6">
                <n-button size="tiny" type="primary" secondary @click="copyText(preview.entry_url, '主订阅源地址')">
                  <template #icon><n-icon :component="CopyOutline" /></template>
                  复制入口
                </n-button>
                <n-button
                  size="tiny"
                  quaternary
                  tag="a"
                  :href="preview.portal_url"
                  target="_blank"
                  rel="noopener"
                >
                  <template #icon><n-icon :component="OpenOutline" /></template>
                  打开门户页
                </n-button>
              </n-space>
            </div>

            <div class="mirrors">
              <span class="mirrors__label">可用加速线路：</span>
              <n-tag
                v-for="(url, key) in preview.mirrors"
                :key="key"
                size="small"
                :bordered="false"
                class="mirror-tag"
                @click="copyText(`${url}entry.json`, `${key} 线路入口`)"
              >
                {{ key === "pages" ? "GitHub Pages" : key === "jsdelivr" ? "jsDelivr CDN" : "GitHub Raw" }}
              </n-tag>
            </div>
          </div>

          <div class="entry-card__qr">
            <n-radio-group v-model:value="qrTarget" size="small">
              <n-radio-button value="raw">App 内扫码</n-radio-button>
              <n-radio-button value="funread">系统·FunRead</n-radio-button>
              <n-radio-button value="legado">系统·阅读</n-radio-button>
            </n-radio-group>
            <div class="qr-frame">
              <n-qr-code v-if="qrValue" :value="qrValue" :size="140" :padding="0" type="svg" />
            </div>
            <span class="qr-hint">
              {{
                qrTarget === "raw"
                  ? "FunRead / 开源阅读「订阅源 → 扫码导入」通用"
                  : qrTarget === "funread"
                    ? "手机系统相机 / 浏览器扫码唤起 FunRead"
                    : "手机系统相机 / 浏览器扫码唤起开源「阅读」"
              }}
            </span>
          </div>
        </section>

        <!-- 发布操作条 -->
        <section class="action-card">
          <n-alert
            v-if="!preview.github_configured"
            type="warning"
            :show-icon="false"
            class="config-warn"
          >
            当前后端尚未检测到可用的 GitHub 发布凭证。请确保已安装 <code>funread[publish]</code>，后端会自动复用
            <code>funsecret</code> 中 <code>fundrive/github/access_token</code>（亦可在
            <code>config.toml</code> 的 <code>[publish]</code> 段配置 <code>github_token</code>）。
          </n-alert>

          <div class="action-bar">
            <div class="action-bar__left">
              <span class="action-label">单片上限</span>
              <n-input-number
                v-model:value="maxItemsPerPart"
                size="small"
                :min="20"
                :max="2000"
                :step="100"
                :disabled="running"
                class="part-input"
              />
              <n-checkbox v-model:checked="excludeFailed" :disabled="running" @update:checked="loadPreview">
                剔除实测失败死源
              </n-checkbox>
              <n-checkbox v-model:checked="forcePublish" :disabled="running">
                强制全量覆盖（忽略 SHA256 增量对比）
              </n-checkbox>
              <n-checkbox v-model:checked="cleanupLegacy" :disabled="running">
                同步清理远端旧目录（funread/）
              </n-checkbox>
            </div>
            <n-button
              type="primary"
              :loading="starting || running"
              :disabled="!preview.github_configured && !running"
              @click="startPublish"
            >
              <template #icon><n-icon :component="RocketOutline" /></template>
              {{ running ? "正在发布到 GitHub…" : "一键增量发布快照" }}
            </n-button>
          </div>

          <div v-if="progress" class="progress-box">
            <div class="progress-box__head">
              <span>{{ progress.detail || `进度 ${progress.done}/${progress.total}` }}</span>
              <n-button v-if="!running" size="tiny" quaternary @click="progress = null">关闭</n-button>
            </div>
            <n-progress
              type="line"
              :percentage="percent"
              :processing="running"
              :status="
                progress.state === 'error'
                  ? 'error'
                  : progress.state === 'done'
                    ? 'success'
                    : 'default'
              "
              :show-indicator="false"
            />
          </div>
        </section>

        <!-- 分桶发布预览 -->
        <section class="buckets-section">
          <div class="section-head">
            <h3>待发布源分桶预览</h3>
            <span class="section-sub">
              已启用书源 {{ preview.total_book_sources }} 条 · 已启用订阅源 {{ preview.total_rss_sources }} 条（按质量分降序分片，默认 1000 条/片、上限 2000 条，且单片 &lt; 5 MB）
            </span>
          </div>
          <div class="bucket-grid">
            <article v-for="bucket in preview.buckets" :key="bucket.key" class="bucket-card">
              <div class="bucket-card__top">
                <strong>{{ bucket.title }}</strong>
                <n-tag
                  size="small"
                  :type="bucket.source_type === 'book' ? 'info' : 'warning'"
                  :bordered="false"
                >
                  {{ bucket.source_type === "book" ? "书源" : "RSS" }}
                </n-tag>
              </div>
              <p class="bucket-card__desc">{{ bucket.description }}</p>
              <div class="bucket-card__stats">
                <span><strong>{{ bucket.source_count }}</strong> 条</span>
                <span><strong>{{ bucket.part_count }}</strong> 片</span>
                <span>{{ formatBytes(bucket.total_bytes) }}</span>
              </div>
              <div class="bucket-card__path">
                <code>{{ preview.dist_dir }}/{{ bucket.subpath }}/</code>
              </div>
            </article>
          </div>
        </section>
      </template>
    </n-spin>
  </section>
</template>

<style scoped>
.publish-page {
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

.entry-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 296px;
  gap: 20px;
  padding: 18px;
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
}

.entry-card__main {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.entry-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.entry-card__head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}

.entry-card__desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.entry-url-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  background: var(--surface-sunken);
  border-radius: 8px;
  font-size: 12px;
  word-break: break-all;
}

.mirrors {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.mirrors__label {
  font-size: 12px;
  color: var(--text-muted);
}

.mirror-tag {
  cursor: pointer;
}

.entry-card__qr {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding-left: 16px;
  border-left: 1px solid var(--border-subtle);
}

.qr-frame {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  background: #ffffff;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  line-height: 0;
}

.qr-frame :deep(.n-qr-code) {
  box-sizing: content-box;
  flex-shrink: 0;
}

.qr-hint {
  font-size: 12px;
  color: var(--text-muted);
  text-align: center;
}

.action-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 14px;
  padding: 16px 18px;
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
}

.action-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.action-bar__left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.action-label {
  font-size: 13px;
  color: var(--text-muted);
}

.part-input {
  width: 108px;
}

.progress-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.progress-box__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
}

.buckets-section {
  margin-top: 16px;
}

.section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.section-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}

.section-sub {
  font-size: 12px;
  color: var(--text-muted);
}

.bucket-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.bucket-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
}

.bucket-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bucket-card__desc {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
  min-height: 34px;
}

.bucket-card__stats {
  display: flex;
  gap: 14px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.bucket-card__path {
  font-size: 11px;
  color: var(--text-muted);
}

@media (max-width: 820px) {
  .entry-card {
    grid-template-columns: 1fr;
  }

  .entry-card__qr {
    padding-left: 0;
    padding-top: 14px;
    border-left: 0;
    border-top: 1px solid var(--border-subtle);
  }
}
</style>
