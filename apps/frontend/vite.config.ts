import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    // 开发时可选：网页走 /colyseus 连游戏服务器（和部署以后 Caddy 做的一样，去掉 /colyseus 转给 2567）。
    // 平时网页直接连 2567，用不到这里；什么时候用见 src/net.ts 里 SERVER_URL 的说明
    proxy: {
      "/colyseus": { target: "http://localhost:2567", ws: true, rewrite: (path) => path.replace(/^\/colyseus/, "") },
      // 自制派系的接口和派系板图（派系工坊、开局设置的名单）：开发时转给本机的游戏服务器。
      // 部署以后是 Caddy 带着网站密码转的（tools/deploy/Caddyfile.template）
      "/factions": { target: "http://localhost:2567" },
      "/faction-art": { target: "http://localhost:2567" },
      // 账户的接口（M8-1）：注册、登录……开发时转给本机的游戏服务器。部署以后也是 Caddy 带着网站密码转的
      "/api": { target: "http://localhost:2567" },
    },
  },
});
