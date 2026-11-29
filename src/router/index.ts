/**
 * B 端采集源管理台路由（统一挂在 `/admin` 下）。
 *
 * 生产态的路由兜底由 `server/serve.js` 负责 —— 它按 base 做 SPA fallback，
 * 并且把 `/api` 与 `/healthz` 排在最前面反代掉，所以这里的路由永远不会被后端
 * 路径撞上。
 */

import type { RouteRecordRaw } from "vue-router";
import { createRouter, createWebHistory } from "vue-router";

import { useAuth } from "../composables/useAuth";

const AdminLayout = () => import("../layouts/AdminLayout.vue");

const routes: RouteRecordRaw[] = [
  { path: "/", redirect: "/admin" },

  {
    path: "/admin",
    component: AdminLayout,
    children: [
      { path: "", redirect: "/admin/sources" },
      {
        path: "sources",
        name: "admin-sources",
        component: () => import("../views/admin/SourcesView.vue"),
        meta: { admin: true, title: "采集源管理" },
      },
      {
        path: "merge",
        name: "admin-merge",
        component: () => import("../views/admin/MergeView.vue"),
        meta: { admin: true, title: "合并中心" },
      },
      {
        //  和 /admin/sources 不是一回事：那一页管产出源列表的 URL，
        //  这一页管采集下来的单个源的可用性与启停。
        path: "pool",
        name: "admin-pool",
        component: () => import("../views/admin/PoolView.vue"),
        meta: { admin: true, title: "候选源池" },
      },
      {
        path: "publish",
        name: "admin-publish",
        component: () => import("../views/admin/PublishView.vue"),
        meta: { admin: true, title: "发布中心" },
      },
      {
        path: "users",
        name: "admin-users",
        component: () => import("../views/admin/UsersView.vue"),
        meta: { admin: true, title: "人员管理" },
      },
      {
        //  任意已登录账号（含 OIDC 普通读者与管理员）均可管理自己的设备 Token
        path: "devices",
        name: "admin-devices",
        component: () => import("../views/admin/DevicesView.vue"),
        meta: { auth: true, title: "设备凭据" },
      },
      {
        path: "login",
        name: "admin-login",
        component: () => import("../views/admin/AdminLoginView.vue"),
        meta: { public: true, bare: true, title: "管理端登录" },
      },
    ],
  },

  { path: "/:pathMatch(.*)*", redirect: "/admin" },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(_to, _from, saved) {
    return saved ?? { top: 0 };
  },
});

router.beforeEach(async (to) => {
  document.title = to.meta.title ? `${to.meta.title} · FunRead 管理台` : "FunRead 管理台";

  if (to.meta.public) return true;

  const auth = useAuth();
  const state = await auth.ensure();

  if (to.meta.admin) {
    if (state?.admin) return true;
    return { name: "admin-login", query: { next: to.fullPath } };
  }

  if (to.meta.auth) {
    if (state?.authenticated || state?.admin) return true;
    return { name: "admin-login", query: { next: to.fullPath } };
  }

  return true;
});

export default router;
