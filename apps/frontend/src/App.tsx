import { useEffect, type ReactNode } from "react";
import { Shell } from "./app/Shell.tsx";
import { href, navigate, useRoute } from "./app/router.ts";
import { loadAccount, useAccount } from "./app/account.ts";
import { AccountPage } from "./pages/account/AccountPage.tsx";
import { UsersPage } from "./pages/admin/UsersPage.tsx";
import { resumeAfterReload, useOnline } from "./net.ts";
import { AoiPreview } from "./aoi/AoiPreview.tsx";
import { BpPage } from "./pages/bp/BpPage.tsx";
import { CodexPage } from "./pages/codex/CodexPage.tsx";
import { GamesPage } from "./pages/games/GamesPage.tsx";
import { NeedLogin } from "./pages/games/NeedLogin.tsx";
import { ReplayPage } from "./pages/games/ReplayPage.tsx";
import { StatsPage } from "./pages/games/StatsPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { LocalPage } from "./pages/LocalPage.tsx";
import { RoomPage } from "./pages/RoomPage.tsx";
import { RulesPage } from "./pages/rules/RulesPage.tsx";
import { WorkshopHome } from "./pages/workshop/WorkshopHome.tsx";
import { WorkshopPage } from "./pages/workshop/WorkshopPage.tsx";

/** 要登录才能用的页面（M8-3 第 2 步：派系工坊）：没登录时显示"先登录"，登录好了直接换成这一页 */
function LoginFirst({ what, children }: { what: string; children: ReactNode }) {
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);
    if (checking) return <Shell><p className="muted">正在读…</p></Shell>;
    if (account === null) return <Shell><NeedLogin what={what} /></Shell>;
    return children;
}

/** 网址 # 后面是哪一页就显示哪一页（见 app/router.ts） */
export function App() {
    const route = useRoute();
    const roomId = useOnline((s) => s.room?.roomId ?? null);

    // 以前的网址（#aoi-local、#aoi-preview、空的 #）换成新的写法
    const raw = window.location.hash;
    useEffect(() => {
        if (raw === "" || raw === "#" || raw === "#aoi-local" || raw === "#aoi-preview") navigate(route, true);
    }, [raw]);   // eslint-disable-line react-hooks/exhaustive-deps

    // 存着登录令牌：问服务器"我是谁"（M8-1）
    useEffect(() => { void loadAccount(); }, []);

    // 刷新页面以后：这个标签页刚才在一个房间里，自动带着座位令牌回去
    useEffect(() => {
        // 管理页（历史对局、回放、统计）也不回：在那边刷新不要被拉回房间
        if (route.name !== "local" && route.name !== "preview" && route.name !== "games" && route.name !== "replay" && route.name !== "stats" && route.name !== "users") resumeAfterReload();
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps

    // 进了一个房间（开房间、用房间码加入、回到房间）：网址换成这个房间的，分享出去朋友点开就能进
    useEffect(() => {
        if (roomId !== null) navigate({ name: "room", code: roomId });
    }, [roomId]);

    switch (route.name) {
        case "home": return <HomePage />;
        case "room": return <RoomPage code={route.code} />;
        case "local": return <LocalPage />;
        case "codex": return <CodexPage category={route.category} item={route.item} />;
        case "rules": return <RulesPage book={route.book} page={route.page} />;
        case "workshop": return <LoginFirst what="用派系工坊">{route.edit === true ? <WorkshopPage /> : <WorkshopHome />}</LoginFirst>;
        case "bp": return <BpPage />;
        case "preview": return <AoiPreview />;
        case "games": return <GamesPage />;
        case "replay": return <ReplayPage code={route.code} />;
        case "stats": return <StatsPage />;
        case "account": return <AccountPage />;
        case "users": return <UsersPage />;
        case "notFound":
            return (
                <Shell>
                    <section className="ui-panel empty-page">
                        <h1>没有这一页</h1>
                        <p className="muted">可能是网址打错了。</p>
                        <a className="ui-btn" href={href({ name: "home" })}>回首页</a>
                    </section>
                </Shell>
            );
    }
}
