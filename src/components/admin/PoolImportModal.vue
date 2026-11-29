<script setup lang="ts">
/**
 * 候选源池本地 JSON 导入弹窗（POST /api/v1/pool/import）。
 * 支持直接粘贴单条/多条 Legado 书源或 RSS 源 JSON，或上传本地 .json 文件。
 */
import { CloudUploadOutline } from "@vicons/ionicons5";
import { useMessage } from "naive-ui";
import { computed, ref, watch } from "vue";

import { api } from "../../api/client";
import type { PoolImportResult, SourceType } from "../../api/types";
import { SOURCE_TYPE_LABEL } from "../../utils/display";

const show = defineModel<boolean>("show", { required: true });

const props = defineProps<{
  sourceType: SourceType;
}>();

const emit = defineEmits<{ imported: [result: PoolImportResult] }>();

const message = useMessage();
const rawJson = ref("");
const importing = ref(false);
const error = ref("");
const fileInput = ref<HTMLInputElement | null>(null);

watch(show, (open) => {
  if (open) {
    error.value = "";
  }
});

const parsedPreview = computed<{ items: Record<string, unknown>[] | null; error: string }>(() => {
  const text = rawJson.value.trim();
  if (!text) return { items: null, error: "" };
  try {
    const parsed: unknown = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    if (!list.length) return { items: null, error: "JSON 数组为空" };
    if (list.length > 2000) return { items: null, error: "单次最多导入 2000 条规则" };
    if (!list.every((item) => item && typeof item === "object" && !Array.isArray(item))) {
      return { items: null, error: "每条规则必须是 JSON 对象" };
    }
    return { items: list as Record<string, unknown>[], error: "" };
  } catch (reason) {
    return { items: null, error: reason instanceof Error ? reason.message : "JSON 格式错误" };
  }
});

function pickFile() {
  fileInput.value?.click();
}

async function onFileChange(event: Event) {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  target.value = "";
  if (!file) return;
  try {
    rawJson.value = await file.text();
    error.value = "";
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "读取文件失败";
  }
}

async function submit() {
  if (importing.value) return;
  if (parsedPreview.value.error) {
    error.value = parsedPreview.value.error;
    return;
  }
  const items = parsedPreview.value.items;
  if (!items) {
    error.value = "请粘贴或上传合法的规则 JSON";
    return;
  }
  importing.value = true;
  error.value = "";
  try {
    const result = await api.importPoolSources(props.sourceType, items);
    message.success(
      `已导入 ${result.imported} 条${SOURCE_TYPE_LABEL[props.sourceType]}，扫描 ${result.scanned} 条，启用 ${result.enabled} 条`,
    );
    rawJson.value = "";
    show.value = false;
    emit("imported", result);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "导入失败";
  } finally {
    importing.value = false;
  }
}
</script>

<template>
  <n-modal
    v-model:show="show"
    preset="card"
    :title="`直接导入${SOURCE_TYPE_LABEL[sourceType]} JSON`"
    class="import-modal"
    :mask-closable="!importing"
  >
    <div class="import-bar">
      <span class="import-bar__desc">
        支持单条 JSON 对象或数组（单次最多 2000 条），无需先托管到公网 URL。
      </span>
      <input
        ref="fileInput"
        type="file"
        accept=".json,application/json"
        class="sr-only"
        @change="onFileChange"
      />
      <n-button size="small" secondary @click="pickFile">
        <template #icon><n-icon :component="CloudUploadOutline" /></template>
        选择本地 JSON 文件
      </n-button>
    </div>

    <n-alert v-if="error || parsedPreview.error" type="error" :show-icon="false" class="import-alert">
      {{ error || parsedPreview.error }}
    </n-alert>
    <n-alert v-else-if="parsedPreview.items" type="info" :show-icon="false" class="import-alert">
      已识别 <strong>{{ parsedPreview.items.length }}</strong> 条{{ SOURCE_TYPE_LABEL[sourceType] }}规则，确认后将写入候选源池并自动扫描。
    </n-alert>

    <n-input
      v-model:value="rawJson"
      type="textarea"
      :autosize="{ minRows: 12, maxRows: 22 }"
      spellcheck="false"
      placeholder='粘贴 Legado 规则 JSON，例如：[{"bookSourceName": "...", "bookSourceUrl": "..."}]'
      class="import-editor"
    />

    <template #footer>
      <n-space justify="end">
        <n-button size="small" :disabled="importing" @click="show = false">取消</n-button>
        <n-button
          size="small"
          type="primary"
          :loading="importing"
          :disabled="!parsedPreview.items"
          @click="submit"
        >
          导入并扫描
        </n-button>
      </n-space>
    </template>
  </n-modal>
</template>

<style scoped>
.import-modal {
  width: min(760px, calc(100vw - 32px));
}

.import-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.import-bar__desc {
  font-size: 12px;
  color: var(--text-muted);
}

.import-alert {
  margin-bottom: 12px;
}

.import-editor :deep(textarea) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
}
</style>
