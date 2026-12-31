import { useEffect, type ReactNode } from "react";
import { Shell } from "./app/Shell.tsx";
import { href, navigate, useRoute } from "./app/router.ts";
import { loadAccount, useAccount } from "./app/account.ts";
import {
    setAdminFeedbackNews, setFeedbackNews, watchAdminFeedbackNews, watchFeedbackNews,
} from "./app/feedbackNews.ts";
import { setProposalNews, watchProposalNews } from "./app/proposalNews.ts";
import { FeedbackWidget } from "./app/FeedbackWidget.tsx";
import { GlobalChatDock } from "./app/GlobalChatDock.tsx";
import { UpdateAnnouncementDialog } from "./app/UpdateDialogs.tsx";
import { AccountPage } from "./pages/account/AccountPage.tsx";
import { MyFeedbackPage } from "./pages/account/MyFeedbackPage.tsx";
import { FeedbackPage } from "./pages/admin/FeedbackPage.tsx";
import { ProposalsPage } from "./pages/admin/ProposalsPage.tsx";
import { UsersPage } from "./pages/admin/UsersPage.tsx";
import { resumeAfterReload, useOnline } from "./net.ts";
import { AoiPreview } from "./aoi/AoiPreview.tsx";
import { BpPage } from "./pages/bp/BpPage.tsx";
import { CodexPage } from "./pages/codex/CodexPage.tsx";
import { GamesPage } from "./pages/games/GamesPage.tsx";
import { HotGamesPage } from "./pages/games/HotGamesPage.tsx";
import { NeedLogin } from "./pages/games/NeedLogin.tsx";
import { ReplayPage } from "./pages/games/ReplayPage.tsx";
import { StatsPage } from "./pages/games/StatsPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { LocalPage } from "./pages/LocalPage.tsx";
import { RoomPage } from "./pages/RoomPage.tsx";
import { RulesPage } from "./pages/rules/RulesPage.tsx";
import { AbilityCodePage } from "./pages/workshop/AbilityCodePage.tsx";
import { CreativeWorkshopHome } from "./pages/workshop/CreativeWorkshopHome.tsx";
import { WorkshopHome } from "./pages/workshop/WorkshopHome.tsx";
import { WorkshopPage } from "./pages/workshop/WorkshopPage.tsx";
import { MapWorkshopHome } from "./pages/workshop/maps/MapWorkshopHome.tsx";
import { MapWorkshopEditor } from "./pages/workshop/maps/MapWorkshopEditor.tsx";
import { syncTrial, useTrialReady } from "./pages/workshop/trial.ts";

/** 要登录才能用的页面（M8-3 第 2 步：派系工坊）：没登录时显示"先登录"，登录好了直接换成这一页 */
function LoginFirst({ what, children }: { what: string; children: ReactNode }) {
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);
    if (checking) return <Shell><p className="muted">正在读…</p></Shell>;
    if (account === null) return <Shell><NeedLogin what={what} /></Shell>;
    return children;
}

/**
 * 用得到试跑能力的页面（M7-5：派系工坊、本地试玩）：这个账户存的试跑能力登记好了才画。
 * 没存过试跑能力的人当场就是好的，看不到这一行
 */
function TrialGate({ children }: { children: ReactNode }) {
    const ready = useTrialReady();
    if (!ready) return <Shell><p className="muted">正在载入试跑的能力…</p></Shell>;
    return children;
}

/** 网址 # 后面是哪一页就显示哪一页（见 app/router.ts） */
export function App() {
    const route = useRoute();
    const roomId = useOnline((s) => s.room?.roomId ?? null);
    const accountId = useAccount((s) => s.account?.id ?? null);

    // 以前的网址（#aoi-local、#aoi-preview、空的 #）换成新的写法
    const raw = window.location.hash;
    useEffect(() => {
        if (raw === "" || raw === "#" || raw === "#aoi-local" || raw === "#aoi-preview") navigate(route, true);
    }, [raw]);   // eslint-disable-line react-hooks/exhaustive-deps

    // 存着登录令牌：问服务器"我是谁"（M8-1）
    useEffect(() => { void loadAccount(); }, []);

    // 刷新页面以后：这个标签页刚才在一个房间里，自动带着座位令牌回去
    useEffect(() => {
        // 管理页与个人反馈页也不回：在那边刷新不要被拉回房间
        if (route.name !== "local" && route.name !== "preview" && route.name !== "games" && route.name !== "hotGames" && route.name !== "replay" && route.name !== "stats" && route.name !== "users" && route.name !== "proposals" && route.name !== "feedback" && route.name !== "myFeedback") resumeAfterReload();
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps

    // 提案箱与反馈表的管理员提醒：管理员登录着的时候，隔一会儿问一次有没有没看过的新投稿/新反馈；别的账户不问
    const isAdmin = useAccount((s) => s.account?.admin === true);
    useEffect(() => {
        if (!isAdmin) {
            setProposalNews(0);
            setAdminFeedbackNews(0);
            return;
        }
        const stopProposals = watchProposalNews();
        const stopAdminFeedback = watchAdminFeedbackNews();
        return () => {
            stopProposals();
            stopAdminFeedback();
        };
    }, [isAdmin, accountId]);

    // 我的反馈更新提醒：登录玩家隔一会儿问一次有没有状态或管理员留言更新；未登录不问
    useEffect(() => {
        if (accountId === null) {
            setFeedbackNews(0);
            return;
        }
        return watchFeedbackNews();
    }, [accountId]);

    // 试跑的能力（M7-5，上传的人存在自己浏览器里的能力代码）：只在派系工坊、本地试玩登记，换到别的页面就拿掉。
    // 联机的房间、回放、别的页面里不运行这些代码
    const usesTrial = route.name === "workshop" || route.name === "local";
    useEffect(() => { void syncTrial(usesTrial, accountId); }, [usesTrial, accountId]);

    // 进了一个房间（开房间、用房间码加入、回到房间）：网址换成这个房间的，分享出去朋友点开就能进
    useEffect(() => {
        if (roomId !== null) navigate({ name: "room", code: roomId });
    }, [roomId]);

    const page = (() => {
        switch (route.name) {
            case "home": return <HomePage />;
            case "hotGames": return <HotGamesPage />;
            case "room": return <RoomPage code={route.code} />;
            case "local": return <TrialGate><LocalPage /></TrialGate>;
            case "codex": return <CodexPage category={route.category} item={route.item} />;
            case "rules": return <RulesPage book={route.book} page={route.page} />;
            case "workshop":
                return (
                    <LoginFirst what="用创意工坊">
                        <TrialGate>
                            {route.section === "maps"
                                ? (route.edit === true ? <MapWorkshopEditor /> : <MapWorkshopHome />)
                                : route.section === "factions"
                                    ? (route.edit === true ? <WorkshopPage /> : route.code === true ? <AbilityCodePage /> : <WorkshopHome />)
                                    : route.edit === true
                                        ? <WorkshopPage />
                                        : route.code === true
                                            ? <AbilityCodePage />
                                            : <CreativeWorkshopHome />}
                        </TrialGate>
                    </LoginFirst>
                );
            case "bp": return <BpPage />;
            case "preview": return <AoiPreview />;
            case "games": return <GamesPage />;
            case "replay": return <ReplayPage code={route.code} initialSeat={route.seat} from={route.from} />;
            case "stats": return <StatsPage />;
            case "account": return <AccountPage />;
            case "myFeedback": return <MyFeedbackPage />;
            case "users": return <UsersPage />;
            case "proposals": return <ProposalsPage />;
            case "feedback": return <FeedbackPage />;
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
    })();

    return (
        <>
            {page}
            <GlobalChatDock />
            <FeedbackWidget />
            <UpdateAnnouncementDialog />
        </>
    );
}
