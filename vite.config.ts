import vue from "@vitejs/plugin-vue";
import { NaiveUiResolver } from "unplugin-vue-components/resolvers";
import Components from "unplugin-vue-components/vite";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  //  同一个变量名也被 server/config.js 读 —— dev 代理和打包后的 CLI 必须指向
  //  同一个后端，否则 `pnpm dev` 能用而 `funread-web server run` 不能，
  //  或者反过来，排查起来极其费时。
  const backend = loadEnv(mode, ".", "").FUNREAD_API_BASE_URL || "http://127.0.0.1:18811";
  const proxy = {
    "/api": { target: backend, changeOrigin: true },
    "/healthz": { target: backend, changeOrigin: true },
  };

  return {
    plugins: [vue(), Components({ resolvers: [NaiveUiResolver()], dts: false })],
    server: { host: "0.0.0.0", port: 8811, strictPort: true, proxy },
    preview: { host: "0.0.0.0", port: 8811, strictPort: true, proxy },
    build: {
      //  独立静态资源前缀，避免与可选挂载的 funread-client（Flutter Web 的 /assets/）冲突。
      assetsDir: "admin-assets",
      //  naive-ui 整体 vendor chunk 约 630 kB（gzip ~177 kB），拆成独立长期缓存包即可。
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("node_modules")) {
              if (id.includes("naive-ui") || id.includes("@css-render")) return "naive-ui-vendor";
              if (id.includes("vue-router")) return "vue-vendor";
              if (id.includes("/vue/") || id.includes("@vue/")) return "vue-vendor";
              return undefined;
            }
            if (id.includes("/src/views/admin/")) return "admin";
            return undefined;
          },
        },
      },
    },
  };
});
