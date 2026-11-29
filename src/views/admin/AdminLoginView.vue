<script setup lang="ts">
/**
 * B 端管理台登录与权限闸门。
 *
 * 两种状态合并在一页：
 * 1. 未登录：支持账号口令或 Casdoor OIDC 登录，登录成功后跳回目标管理页。
 * 2. 已登录但非管理员：明确提示权限不足，支持退出并切换管理员账号。
 */
import { useMessage } from "naive-ui";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";

import { useAuth } from "../../composables/useAuth";
import { safeInternalNext } from "../../utils/display";

const route = useRoute();
const router = useRouter();
const message = useMessage();
const auth = useAuth();

const username = ref("");
const password = ref("");
const submitting = ref(false);
const ready = ref(false);

const next = computed(() => safeInternalNext(route.query.next, "/admin/sources"));
const loggedInWithoutAdmin = computed(() => auth.authenticated.value && !auth.isAdmin.value);

function ssoLogin() {
  window.location.assign(`/api/v1/auth/oidc/login?next=${encodeURIComponent(next.value)}`);
}

async function submit() {
  if (!username.value.trim() || !password.value) return;
  submitting.value = true;
  try {
    const session = await auth.login(username.value.trim(), password.value);
    if (session?.admin) {
      await router.replace(next.value);
    }
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "登录失败");
  } finally {
    submitting.value = false;
  }
}

async function switchAccount() {
  await auth.logout();
  username.value = "";
  password.value = "";
}

onMounted(async () => {
  const session = await auth.ensure();
  if (session?.admin) {
    await router.replace(next.value);
    return;
  }
  ready.value = true;
});
</script>

<template>
  <div class="gate">
    <div class="gate__card">
      <div class="gate__brand" aria-hidden="true">f</div>

      <template v-if="!ready">
        <h1 class="gate__title">funread 管理</h1>
        <p class="gate__subtitle">正在检查登录状态…</p>
        <div class="gate__loading"><n-spin /></div>
      </template>

      <template v-else-if="loggedInWithoutAdmin">
        <h1 class="gate__title">需要管理员权限</h1>
        <p class="gate__subtitle">
          当前登录的是<strong>{{ auth.username.value || "未知账号" }}</strong
          >，它是普通账号，无法进入采集源管理台。<br />
          {{
            auth.oidcEnabled.value
              ? "请使用具备管理员角色的统一账号登录。"
              : "请切换管理员账号，或由管理员在「人员管理」中为该账号提权。"
          }}
        </p>

        <n-button type="primary" block size="large" @click="switchAccount">
          换个账号登录
        </n-button>

        <p v-if="!auth.oidcEnabled.value" class="gate__hint">
          尚无管理员时，可在服务器执行
          <code>funread-api accounts create-admin &lt;用户名&gt;</code> 创建。
        </p>
      </template>

      <template v-else>
        <h1 class="gate__title">funread 管理</h1>
        <p class="gate__subtitle">书源采集、候选源池与人员管理控制台</p>

        <n-button
          v-if="auth.oidcEnabled.value"
          type="primary"
          block
          size="large"
          @click="ssoLogin"
        >
          使用统一账号登录
        </n-button>

        <n-form v-else @submit.prevent="submit">
          <n-form-item label="管理员账号" :show-feedback="false">
            <n-input
              v-model:value="username"
              placeholder="用户名"
              :input-props="{ autocapitalize: 'off', autocorrect: 'off', autocomplete: 'username' }"
            />
          </n-form-item>
          <n-form-item label="口令" :show-feedback="false">
            <n-input
              v-model:value="password"
              type="password"
              show-password-on="click"
              placeholder="口令"
              :input-props="{ autocomplete: 'current-password' }"
              @keyup.enter="submit"
            />
          </n-form-item>
          <n-button
            type="primary"
            block
            size="large"
            class="gate__submit"
            :loading="submitting"
            attr-type="submit"
          >
            登录管理台
          </n-button>
        </n-form>

        <p v-if="!auth.oidcEnabled.value" class="gate__hint">
          首次部署可在服务器执行
          <code>funread-api accounts create-admin &lt;用户名&gt;</code> 创建管理员。
        </p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.gate {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100dvh;
  padding: var(--space-4);
}

.gate__card {
  width: min(100%, 380px);
  padding: var(--space-6) var(--space-5);
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  box-shadow: 0 8px 30px rgb(0 0 0 / 8%);
}

.gate__brand {
  display: grid;
  width: 44px;
  height: 44px;
  margin: 0 auto var(--space-3);
  place-items: center;
  font-size: 22px;
  font-weight: 700;
  color: var(--accent-fg);
  background: var(--accent);
  border-radius: 12px;
}

.gate__title {
  margin: 0 0 var(--space-1);
  font-size: 24px;
  font-weight: 700;
  text-align: center;
}

.gate__subtitle {
  margin: 0 0 var(--space-5);
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-muted);
  text-align: center;
}

.gate__loading {
  display: flex;
  justify-content: center;
  padding: var(--space-4) 0;
}

.gate__submit {
  margin-top: var(--space-4);
}

.gate__hint {
  margin: var(--space-5) 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-muted);
  text-align: center;
}

.gate__hint code {
  padding: 1px 4px;
  font-size: 11px;
  background: var(--fill-weak, rgba(128, 128, 128, 0.14));
  border-radius: 4px;
}
</style>
