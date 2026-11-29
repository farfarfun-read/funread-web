<script setup lang="ts">
/** B 端采集与管理台外壳。 */
import {
  CloudUploadOutline,
  GitMergeOutline,
  KeyOutline,
  LayersOutline,
  LogOutOutline,
  MoonOutline,
  PeopleOutline,
  RocketOutline,
  SunnyOutline,
} from "@vicons/ionicons5";
import { darkTheme, dateZhCN, zhCN } from "naive-ui";
import { computed } from "vue";
import { useRouter } from "vue-router";

import { useAuth } from "../composables/useAuth";
import { useNaiveThemeOverrides } from "../composables/useNaiveTheme";
import { useTheme } from "../composables/useTheme";

const router = useRouter();
const auth = useAuth();
const { dark, toggle } = useTheme();
const theme = computed(() => (dark.value ? darkTheme : null));
const themeOverrides = useNaiveThemeOverrides(dark);

async function logout() {
  await auth.logout();
  await router.replace({ name: "admin-login" });
}
</script>

<template>
  <n-config-provider
    :theme="theme"
    :theme-overrides="themeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <n-global-style />
    <n-dialog-provider>
      <n-message-provider>
        <div v-if="!$route.meta.bare" class="admin-frame">
          <a class="admin-skip" href="#admin-content">跳转到内容</a>
          <aside class="admin-sidebar">
            <div class="admin-brand">
              <img src="/icon.svg" alt="" class="admin-brand__logo" width="32" height="32" />
              <span>FunRead <small>管理台</small></span>
            </div>
            <nav class="admin-nav" aria-label="管理导航">
              <RouterLink v-if="auth.isAdmin.value" :to="{ name: 'admin-sources' }" class="admin-nav__item">
                <n-icon size="18"><CloudUploadOutline /></n-icon><span>采集源</span>
              </RouterLink>
              <RouterLink v-if="auth.isAdmin.value" :to="{ name: 'admin-merge' }" class="admin-nav__item">
                <n-icon size="18"><GitMergeOutline /></n-icon><span>合并中心</span>
              </RouterLink>
              <RouterLink v-if="auth.isAdmin.value" :to="{ name: 'admin-pool' }" class="admin-nav__item">
                <n-icon size="18"><LayersOutline /></n-icon><span>候选源池</span>
              </RouterLink>
              <RouterLink v-if="auth.isAdmin.value" :to="{ name: 'admin-publish' }" class="admin-nav__item">
                <n-icon size="18"><RocketOutline /></n-icon><span>发布中心</span>
              </RouterLink>
              <RouterLink v-if="auth.isAdmin.value" :to="{ name: 'admin-users' }" class="admin-nav__item">
                <n-icon size="18"><PeopleOutline /></n-icon><span>人员</span>
              </RouterLink>
              <RouterLink :to="{ name: 'admin-devices' }" class="admin-nav__item">
                <n-icon size="18"><KeyOutline /></n-icon><span>设备凭据</span>
              </RouterLink>
            </nav>
            <div class="admin-sidebar__footer">
              <n-button
                quaternary
                class="admin-logout-btn"
                title="退出登录"
                aria-label="退出登录"
                @click="logout"
              >
                <template #icon><n-icon size="18"><LogOutOutline /></n-icon></template>
                <span>{{ auth.username.value || "退出" }}</span>
              </n-button>
              <n-button quaternary circle :aria-label="dark ? '切换到浅色主题' : '切换到深色主题'" :title="dark ? '浅色主题' : '深色主题'" @click="toggle">
                <template #icon><n-icon><SunnyOutline v-if="dark" /><MoonOutline v-else /></n-icon></template>
              </n-button>
            </div>
          </aside>
          <main id="admin-content" class="admin-content"><RouterView /></main>
        </div>
        <RouterView v-else />
      </n-message-provider>
    </n-dialog-provider>
  </n-config-provider>
</template>

<style scoped>
.admin-frame {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  min-height: 100dvh;
}

.admin-skip {
  position: fixed;
  z-index: 100;
  top: -60px;
  left: 16px;
  padding: 10px 14px;
  color: var(--accent-fg);
  background: var(--accent);
  border-radius: 6px;
}

.admin-skip:focus { top: 8px; }

.admin-sidebar {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  min-height: 100dvh;
  padding: var(--space-5) var(--space-3);
  background: var(--surface-raised);
  border-right: 1px solid var(--border-subtle);
}

.admin-brand {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 0 var(--space-2);
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.admin-brand small {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
}

.admin-brand__logo {
  display: block;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  flex-shrink: 0;
}

.admin-nav {
  display: grid;
  gap: 4px;
}

.admin-nav__item {
  display: flex;
  gap: 10px;
  align-items: center;
  min-height: 42px;
  padding: 0 12px;
  font-size: 14px;
  color: var(--text-muted);
  text-decoration: none;
  border-radius: 8px;
  transition: background 0.15s var(--ease), color 0.15s var(--ease);
}

.admin-nav__item.router-link-active,
.admin-nav__item:hover {
  font-weight: 600;
  color: var(--accent);
  background: var(--accent-soft);
}

.admin-nav__item:active { background: var(--surface-sunken); }

.admin-sidebar__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  margin-top: auto;
}

.admin-logout-btn {
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.admin-content {
  width: min(100%, 1480px);
  min-width: 0;
  margin: 0 auto;
  padding: 28px 32px 64px;
}

@media (max-width: 900px) {
  .admin-frame { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
  .admin-sidebar {
    min-height: 0;
    gap: 8px;
    padding: 12px 16px 0;
    border-right: 0;
    border-bottom: 1px solid var(--border-subtle);
  }
  .admin-brand { padding: 0; }
  .admin-nav { display: flex; overflow-x: auto; }
  .admin-nav__item { flex: none; }
  .admin-sidebar__footer { position: absolute; top: 8px; right: 12px; gap: 4px; margin: 0; }
  .admin-logout-btn span { display: none; }
  .admin-content { padding: 20px 16px 48px; }
}
</style>
