import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  // 不加载开发机的 .env*。配置解析只需非空占位符，误走应用连接时必须在联网前失败。
  envDir: false,
  oxc: { jsx: { runtime: "automatic" } },
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  // .worktrees/ 是历史开发用 git worktree（同名测试的旧副本），扫进来会产生
  // 整套幻影失败并拖垮运行时间；node_modules 已在 vitest 默认排除里。
  test: {
    env: { MONGODB_URI: "disabled-in-tests" },
    exclude: ["**/node_modules/**", "**/dist/**", ".worktrees/**"],
  },
});
