<script setup lang="ts">
/**
 * 候选源池单源全链路实时调试弹窗（POST /api/v1/pool/debug）。
 * 逐步执行 search → book_info → toc → content，定位规则失效环节。
 */
import { BugOutline, PlayOutline } from "@vicons/ionicons5";
import { ref, watch } from "vue";

import { api } from "../../api/client";
import type { PoolDebugResult, PoolSource } from "../../api/types";

const show = defineModel<boolean>("show", { required: true });

const props = defineProps<{
  source: PoolSource | null;
}>();

const STAGE_LABEL: Record<string, string> = {
  search: "1. 搜索",
  book_info: "2. 书籍详情",
  toc: "3. 目录解析",
  content: "4. 正文抽取",
};

const keyword = ref("斗破");
const running = ref(false);
const error = ref("");
const result = ref<PoolDebugResult | null>(null);

watch(
  () => props.source?.url_id,
  () => {
    result.value = null;
    error.value = "";
  },
);

async function runDebug() {
  if (!props.source || running.value) return;
  const kw = keyword.value.trim();
  if (!kw) {
    error.value = "请输入调试搜索关键词";
    return;
  }
  running.value = true;
  error.value = "";
  result.value = null;
  try {
    result.value = await api.debugPoolSource(props.source.url_id, kw);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "调试请求失败";
  } finally {
    running.value = false;
  }
}
</script>

<template>
  <n-modal
    v-model:show="show"
    preset="card"
    class="debug-modal"
    :title="`单源全链路调试 · ${source?.name || (source ? `源 ${source.url_id}` : '')}`"
  >
    <div v-if="source" class="debug-meta">
      <span>ID：<code>{{ source.url_id }}</code></span>
      <span v-if="source.domain">域名：{{ source.domain }}</span>
      <span v-if="source.needs_js">需要 JS 引擎</span>
    </div>

    <div class="debug-bar">
      <n-input
        v-model:value="keyword"
        placeholder="输入测试书名或作者关键词"
        :disabled="running"
        @keyup.enter="runDebug"
      >
        <template #prefix><n-icon :component="BugOutline" /></template>
      </n-input>
      <n-button type="primary" :loading="running" @click="runDebug">
        <template #icon><n-icon :component="PlayOutline" /></template>
        运行调试
      </n-button>
    </div>

    <n-alert v-if="error" type="error" :show-icon="false" class="debug-alert">{{ error }}</n-alert>

    <n-spin :show="running">
      <div v-if="result" class="debug-result">
        <n-alert
          :type="result.ok ? 'success' : 'warning'"
          :show-icon="false"
          class="debug-alert"
        >
          {{
            result.ok
              ? `全链路调试通过（关键词「${result.keyword}」，共 ${result.steps.length} 步）`
              : `调试在「${STAGE_LABEL[result.steps[result.steps.length - 1]?.stage] || result.steps[result.steps.length - 1]?.stage || "未知阶段"}」中断`
          }}
        </n-alert>

        <ol class="debug-steps">
          <li
            v-for="step in result.steps"
            :key="step.stage"
            class="debug-step"
            :class="step.ok ? 'debug-step--ok' : 'debug-step--fail'"
          >
            <div class="debug-step__head">
              <strong>{{ STAGE_LABEL[step.stage] || step.stage }}</strong>
              <n-space :size="8" align="center">
                <n-tag size="tiny" :type="step.ok ? 'success' : 'error'" :bordered="false">
                  {{ step.ok ? "通过" : "失败" }}
                </n-tag>
                <span class="debug-step__time">{{ step.elapsed_ms }} ms</span>
              </n-space>
            </div>
            <p v-if="step.summary" class="debug-step__summary">{{ step.summary }}</p>
            <p v-if="step.error" class="debug-step__error">{{ step.error }}</p>
          </li>
        </ol>
      </div>
      <n-empty
        v-else-if="!running"
        description="输入测试关键词并点击「运行调试」，实时验证搜索 → 详情 → 目录 → 正文四步链路"
        class="debug-empty"
      />
    </n-spin>
  </n-modal>
</template>

<style scoped>
.debug-modal {
  width: min(720px, calc(100vw - 32px));
}

.debug-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 12px;
  font-size: 12px;
  color: var(--text-muted);
}

.debug-meta code {
  padding: 1px 4px;
  background: var(--surface-sunken);
  border-radius: 4px;
}

.debug-bar {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}

.debug-alert {
  margin-bottom: 12px;
}

.debug-steps {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.debug-step {
  padding: 12px 14px;
  background: var(--surface-sunken);
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--border-subtle);
  border-radius: 8px;
}

.debug-step--ok {
  border-left-color: var(--accent);
}

.debug-step--fail {
  border-left-color: var(--danger);
}

.debug-step__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.debug-step__time {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}

.debug-step__summary {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.debug-step__error {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--danger);
  overflow-wrap: anywhere;
}

.debug-empty {
  padding: 28px 0;
}
</style>
