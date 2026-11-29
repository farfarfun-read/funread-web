<script setup lang="ts">
/**
 * B 端管理台登录、首次管理员初始化与权限闸门。
 *
 * 完整闭环三种状态：
 * 1. 全新空库（bootstrap === true）：支持在浏览器直接完成「管理口令校验 + 注册首个管理员」。
 * 2. 已登录但非管理员：明确提示权限不足，支持前往「设备凭据」或切换管理员账号。
 * 3. 普通未登录：支持本地账号口令或 Casdoor OIDC 登录。
 */
import { useMessage } from "naive-ui";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";

import { api } from "../../api/client";
import type { AccountSummary } from "../../api/types";
import { useAuth } from "../../composables/useAuth";
import { safeInternalNext } from "../../utils/display";

const route = useRoute();
const router = useRouter();
const message = useMessage();
const auth = useAuth();

const username = ref("");
const password = ref("");
const confirmPassword = ref("");
const adminPassword = ref("");
const submitting = ref(false);
const ready = ref(false);
const summary = ref<AccountSummary | null>(null);

const next = computed(() => safeInternalNext(route.query.next, "/admin/sources"));
const loggedInWithoutAdmin = computed(() => auth.authenticated.value && !auth.isAdmin.value);
const isBootstrap = computed(() => Boolean(summary.value?.bootstrap) && !auth.oidcEnabled.value);
const minPasswordLength = computed(() => summary.value?.min_password_length ?? 8);

function ssoLogin() {
  window.location.assign(`/api/v1/auth/oidc/login?next=${encodeURIComponent(next.value)}`);
}

async function submitLogin() {
  if (!username.value.trim() || !password.value) return;
  submitting.value = true;
  try {
    const session = await auth.login(username.value.trim(), password.value);
    if (session?.admin) {
      await router.replace(next.value);
    } else if (session?.authenticated && next.value.startsWith("/admin/devices")) {
      await router.replace(next.value);
    }
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "登录失败");
  } finally {
    submitting.value = false;
  }
}

async function submitBootstrap() {
  const user = username.value.trim();
  if (!user || !password.value) {
    message.warning("请填写管理员用户名和口令");
    return;
  }
  if (password.value.length < minPasswordLength.value) {
    message.warning(`口令长度至少 ${minPasswordLength.value} 位`);
    return;
  }
  if (password.value !== confirmPassword.value) {
    message.warning("两次输入的口令不一致");
    return;
  }
  if (!adminPassword.value) {
    message.warning("请填写 config.toml 中配置的 [auth] password 管理口令");
    return;
  }
  submitting.value = true;
  try {
    await auth.adminLogin(adminPassword.value);
    const session = await auth.register(user, password.value, "");
    message.success(`首个管理员「${user}」创建成功`);
    if (session?.admin) {
      await router.replace(next.value);
    }
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : "初始化失败");
  } finally {
    submitting.value = false;
  }
}

async function switchAccount() {
  await auth.logout();
  username.value = "";
  password.value = "";
}

function goDevices() {
  void router.replace({ name: "admin-devices" });
}

onMounted(async () => {
  const [session, acct] = await Promise.all([
    auth.ensure(),
    api.accounts().catch(() => null),
  ]);
  summary.value = acct;
  if (session?.admin && !acct?.bootstrap) {
    await router.replace(next.value);
    return;
  }
  ready.value = true;
});
</script>

<template>
  <div class="gate">
    <div class="gate__card">
      <img src="/icon.svg" alt="FunRead" class="gate__logo" width="48" height="48" />

      <template v-if="!ready">
        <h1 class="gate__title">FunRead 管理台</h1>
        <p class="gate__subtitle">正在检查登录状态…</p>
        <div class="gate__loading"><n-spin /></div>
      </template>

      <template v-else-if="isBootstrap">
        <h1 class="gate__title">初始化首个管理员</h1>
        <p class="gate__subtitle">
          当前实例尚无任何账号。验证服务端 <code>[auth] password</code> 后即可直接创建首个管理员账号。
        </p>

        <n-alert
          v-if="!auth.state.value?.auth_required"
          type="warning"
          :show-icon="false"
          class="gate__alert"
        >
          后端尚未配置 <code>[auth] password</code>。请先在
          <code>~/.farfarfun/funread/api/config.toml</code> 设置管理口令并重启后端，或在服务器执行
          <code>funread-api accounts create-admin &lt;用户名&gt;</code>。
        </n-alert>

        <n-form @submit.prevent="submitBootstrap">
          <n-form-item label="服务端管理口令（[auth] password）" :show-feedback="false">
            <n-input
              v-model:value="adminPassword"
              type="password"
              show-password-on="click"
              placeholder="config.toml 中的 [auth] password"
            />
          </n-form-item>
          <n-form-item label="新管理员用户名" :show-feedback="false" class="gate__field">
            <n-input
              v-model:value="username"
              placeholder="例如：admin"
              :input-props="{ autocapitalize: 'off', autocorrect: 'off', autocomplete: 'username' }"
            />
          </n-form-item>
          <n-form-item :label="`登录口令（至少 ${minPasswordLength} 位）`" :show-feedback="false" class="gate__field">
            <n-input
              v-model:value="password"
              type="password"
              show-password-on="click"
              placeholder="设置管理员口令"
              :input-props="{ autocomplete: 'new-password' }"
            />
          </n-form-item>
          <n-form-item label="确认口令" :show-feedback="false" class="gate__field">
            <n-input
              v-model:value="confirmPassword"
              type="password"
              show-password-on="click"
              placeholder="再次输入口令"
              :input-props="{ autocomplete: 'new-password' }"
              @keyup.enter="submitBootstrap"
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
            创建管理员并进入
          </n-button>
        </n-form>
      </template>

      <template v-else-if="loggedInWithoutAdmin">
        <h1 class="gate__title">需要管理员权限</h1>
        <p class="gate__subtitle">
          当前登录的是<strong>{{ auth.username.value || "未知账号" }}</strong
          >，它是普通账号，无法进入采集源管理台。<br />
          {{
            auth.oidcEnabled.value
              ? "请使用具备管理员角色的统一账号登录，或前往管理自己的设备凭据。"
              : "请切换管理员账号，或由管理员在「人员管理」中为该账号提权。"
          }}
        </p>

        <n-button type="primary" block size="large" @click="goDevices">
          管理我的设备凭据
        </n-button>
        <n-button block size="large" class="gate__alt-btn" @click="switchAccount">
          换个账号登录
        </n-button>

        <p v-if="!auth.oidcEnabled.value" class="gate__hint">
          尚无管理员时，可在服务器执行
          <code>funread-api accounts create-admin &lt;用户名&gt;</code> 创建。
        </p>
      </template>

      <template v-else>
        <h1 class="gate__title">FunRead 管理台</h1>
        <p class="gate__subtitle">B 端书源采集、候选源池调试与人员管理</p>

        <n-button
          v-if="auth.oidcEnabled.value"
          type="primary"
          block
          size="large"
          @click="ssoLogin"
        >
          使用统一账号登录
        </n-button>

        <n-form v-else @submit.prevent="submitLogin">
          <n-form-item label="账号" :show-feedback="false">
            <n-input
              v-model:value="username"
              placeholder="用户名"
              :input-props="{ autocapitalize: 'off', autocorrect: 'off', autocomplete: 'username' }"
            />
          </n-form-item>
          <n-form-item label="口令" :show-feedback="false" class="gate__field">
            <n-input
              v-model:value="password"
              type="password"
              show-password-on="click"
              placeholder="口令"
              :input-props="{ autocomplete: 'current-password' }"
              @keyup.enter="submitLogin"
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
          忘记或尚无管理员？可在服务器执行
          <code>funread-api accounts create-admin &lt;用户名&gt;</code>。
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
  width: min(100%, 400px);
  padding: var(--space-6) var(--space-5);
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 16px;
  box-shadow: 0 12px 36px rgb(16 32 96 / 10%);
}

.gate__logo {
  display: block;
  width: 48px;
  height: 48px;
  margin: 0 auto var(--space-3);
  border-radius: 12px;
}

.gate__title {
  margin: 0 0 var(--space-1);
  font-size: 22px;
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

.gate__subtitle code,
.gate__alert code,
.gate__hint code {
  padding: 1px 4px;
  font-size: 11px;
  background: var(--surface-sunken);
  border-radius: 4px;
}

.gate__alert {
  margin-bottom: var(--space-4);
  font-size: 12px;
}

.gate__field {
  margin-top: var(--space-3);
}

.gate__loading {
  display: flex;
  justify-content: center;
  padding: var(--space-4) 0;
}

.gate__submit {
  margin-top: var(--space-4);
}

.gate__alt-btn {
  margin-top: var(--space-3);
}

.gate__hint {
  margin: var(--space-5) 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-muted);
  text-align: center;
}
</style>
