import "./community.ts"; // 登记民间派系，要在别的文件用到引擎之前
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { MovedNotice } from "./app/MovedNotice.tsx";

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <App />
        {/* 还在用旧网址打开：提示改用新网址 */}
        <MovedNotice />
    </StrictMode>,
);