import "./community.ts"; // 登记民间派系，要在别的文件用到引擎之前
import "./app/theme.ts"; // 同步初始化冬日 / 经典主题，避免首屏闪烁
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { MovedNotice } from "./app/MovedNotice.tsx";
import "./styles/winter.css";

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <App />
        {/* 还在用旧网址打开：提示改用新网址 */}
        <MovedNotice />
    </StrictMode>,
);