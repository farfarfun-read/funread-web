<script setup lang="ts">
/**
 * 设备凭据（Device Token）管理。
 *
 * 适用于 funread-client（Android / iOS / Desktop / 跨源 Web）以及启用 Casdoor OIDC 后
 * 为客户端签发长期凭据。后端 `/auth/tokens` 仅操作当前登录账号自己的凭据。
 */
import {
  AddOutline,
  CopyOutline,
  KeyOutline,
  RefreshOutline,
  TrashOutline,
} from "@vicons/ionicons5";
import type { DataTableColumns } from "naive-ui";
import { NButton, NIcon, NPopconfirm, NText, useMessage } from "naive-ui";
import { computed, h, onMounted, ref } from "vue";

import { api } from "../../api/client";
import type { DeviceToken, DeviceTokenCreated } from "../../api/types";
import { formatTime, fromNow } from "../../utils/display";

const message = useMessage();

const devices = ref<DeviceToken[]>([]);
const loading = ref(true);
const error = ref("");
const revokingId = ref<number | null>(null);

const showCreate = ref(false);
const deviceName = ref("");
const creating = ref(false);
const created = ref<DeviceTokenCreated | null>(null);

async function load() {
  loading.value = true;
  error.value = "";
  try {
    devices.value = await api.devices();
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "加载设备列表失败";
  } finally {
    loading.value = false;
  }
}

async function createToken() {
  if (creating.value) return;
  creating.value = true;
  try {
    const issued = await api.createDevice(deviceName.value.trim() || "funread-client");
    created.value = issued;
    deviceName.value = "";
    showCreate.value = false;
    message.success("已签发新设备凭据，请立即复制保存");
    await load();
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "签发失败");
  } finally {
    creating.value = false;
  }
}

async function revoke(row: DeviceToken) {
  revokingId.value = row.id;
  try {
    await api.revokeDevice(row.id);
    devices.value = devices.value.filter((item) => item.id !== row.id);
    if (created.value?.id === row.id) created.value = null;
    message.success(`已吊销「${row.device_name || `设备 #${row.id}`}」`);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "吊销失败");
  } finally {
    revokingId.value = null;
  }
}

async function copyToken(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    message.success("设备凭据已复制到剪贴板");
  } catch {
    message.warning("浏览器禁止自动复制，请手动选中复制");
  }
}

const columns = computed<DataTableColumns<DeviceToken>>(() => [
  {
    title: "ID",
    key: "id",
    width: 72,
    render: (row) => h(NText, { code: true }, () => String(row.id)),
  },
  {
    title: "设备名称",
    key: "device_name",
    minWidth: 180,
    render: (row) => row.device_name || h(NText, { depth: 3 }, () => "未命名设备"),
  },
  {
    title: "签发时间",
    key: "created_at",
    width: 180,
    render: (row) => formatTime(row.created_at),
  },
  {
    title: "最近活跃",
    key: "last_seen_at",
    width: 160,
    render: (row) =>
      row.last_seen_at
        ? h("span", { title: formatTime(row.last_seen_at) }, fromNow(row.last_seen_at))
        : h(NText, { depth: 3 }, () => "尚未使用"),
  },
  {
    title: "操作",
    key: "actions",
    width: 100,
    render: (row) =>
      h(
        NPopconfirm,
        { onPositiveClick: () => revoke(row) },
        {
          trigger: () =>
            h(
              NButton,
              {
                size: "tiny",
                type: "error",
                quaternary: true,
                loading: revokingId.value === row.id,
              },
              {
                icon: () => h(NIcon, null, () => h(TrashOutline)),
                default: () => "吊销",
              },
            ),
          default: () => `确定吊销「${row.device_name || `设备 #${row.id}`}」？该设备将立刻下线。`,
        },
      ),
  },
]);

onMounted(load);
</script>

<template>
  <section class="devices">
    <header class="devices__head">
      <div>
        <div class="devices__title-row">
          <n-icon size="22" color="var(--accent)"><KeyOutline /></n-icon>
          <h1 class="devices__title">设备凭据</h1>
        </div>
        <p class="devices__hint">
          为 <code>funread-client</code>（Web / 手机 / 桌面阅读器）签发或吊销长期 Bearer Token。
          启用 Casdoor 统一账号时，请在此创建凭据后填入客户端。
        </p>
      </div>
      <n-space>
        <n-button size="small" :loading="loading" @click="load">
          <template #icon><n-icon :component="RefreshOutline" /></template>
          刷新
        </n-button>
        <n-button size="small" type="primary" @click="showCreate = true">
          <template #icon><n-icon :component="AddOutline" /></template>
          签发新凭据
        </n-button>
      </n-space>
    </header>

    <n-alert
      v-if="created"
      type="success"
      closable
      title="新设备凭据已签发（仅展示一次，关闭后无法找回）"
      @close="created = null"
    >
      <div class="token-box">
        <code class="token-box__value">{{ created.token }}</code>
        <n-button size="small" type="primary" secondary @click="copyToken(created.token)">
          <template #icon><n-icon :component="CopyOutline" /></template>
          复制凭据
        </n-button>
      </div>
    </n-alert>

    <n-alert v-if="error" type="error" :show-icon="false">{{ error }}</n-alert>

    <div class="table-scroll">
      <n-data-table
        striped
        size="small"
        :columns="columns"
        :data="devices"
        :loading="loading"
        :row-key="(row: DeviceToken) => row.id"
      >
        <template #empty>
          <n-empty description="还没有已签发的设备凭据">
            <template #extra>
              <n-button size="small" type="primary" @click="showCreate = true">
                签发第一个设备凭据
              </n-button>
            </template>
          </n-empty>
        </template>
      </n-data-table>
    </div>

    <n-modal v-model:show="showCreate" preset="card" title="签发设备凭据" class="create-modal">
      <n-form @submit.prevent="createToken">
        <n-form-item label="设备名称" :show-feedback="false">
          <n-input
            v-model:value="deviceName"
            placeholder="例如：Android 手机 / MacBook 浏览器"
            @keyup.enter="createToken"
          />
        </n-form-item>
      </n-form>
      <n-text depth="3" class="modal-hint">
        设备名称仅用于辨识与后续吊销，凭据明文只在签发成功时显示一次。
      </n-text>
      <template #footer>
        <n-space justify="end">
          <n-button size="small" @click="showCreate = false">取消</n-button>
          <n-button size="small" type="primary" :loading="creating" @click="createToken">
            签发
          </n-button>
        </n-space>
      </template>
    </n-modal>
  </section>
</template>

<style scoped>
.devices {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.devices__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}

.devices__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: var(--space-1);
}

.devices__title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}

.devices__hint {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.devices__hint code {
  padding: 1px 5px;
  font-size: 12px;
  background: var(--surface-sunken);
  border-radius: 4px;
}

.token-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
}

.token-box__value {
  flex: 1 1 260px;
  padding: 8px 10px;
  font-size: 12px;
  word-break: break-all;
  background: var(--surface-sunken);
  border-radius: 6px;
}

.create-modal {
  width: min(460px, calc(100vw - 32px));
}

.modal-hint {
  display: block;
  margin-top: 12px;
  font-size: 12px;
}
</style>
