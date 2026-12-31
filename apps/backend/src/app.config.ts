import {
  defineServer,
  defineRoom,
  monitor,
  playground,
  createRouter,
  createEndpoint,
} from "colyseus";

/**
 * Import your Room files
 */
import { GameRoom } from "./rooms/GameRoom.js";
import { adminRoutes } from "./admin.js";
import { gamesRoutes } from "./gamesApi.js";
import { hotGamesRoutes } from "./hotGamesApi.js";
import { factionRoutes } from "./factionApi.js";
import { mapRoutes } from "./mapApi.js";
import { accountRoutes } from "./accounts/accountApi.js";
import { adminUsersRoutes } from "./accounts/adminUsersApi.js";
import { catalogItem } from "@aoi/community";
import { warmupExternalAoiAi } from "@aoi/bot";
import { proposalRoutes } from "./proposalApi.js";
import { proposalHookRoutes } from "./proposalHookApi.js";
import { feedbackRoutes } from "./feedbackApi.js";
import { localAiRoutes } from "./localAiApi.js";
import { globalChatRoutes } from "./globalChatApi.js";
import { statsRoutes } from "./statsApi.js";
import { proposals } from "./proposalStore.js";
import { accounts } from "./accounts/accountStore.js";
import { moveBuiltinFactionsOnStart } from "./builtinFactions.js";
import { moveBuiltinMapsOnStart } from "./builtinMaps.js";
import { store } from "./rooms/store.js";

const server = defineServer({

  /**
   * Define your room handlers:
   */
  rooms: {
    game: defineRoom(GameRoom),
  },

  /**
   * Experimental: Define API routes. Built-in integration with the "playground" and SDK.
   *
   * Usage from SDK:
   *   client.http.get("/api/hello").then((response) => {})
   *
   */
  routes: createRouter({
    api_hello: createEndpoint("/api/hello", { method: "GET" }, async (ctx) => {
      return { message: "Hello World" };
    }),
  }),

  /**
   * Bind your custom express routes here:
   * Read more: https://expressjs.com/en/starter/basic-routing.html
   */
  express: (app) => {

    app.get("/hi", (req, res) => {
      res.send("It's time to kick ass and chew bubblegum!");
    });

    /**
     * 管理员看所有对局（前端 #/games 的"所有对局"、#/stats）：M8-3 起看管理员账户，见 admin.ts 开头
     */
    adminRoutes(app);

    /**
     * 管理账户（M8-5）：所有账户、重置密码、停用、设管理员，见 accounts/adminUsersApi.ts 开头
     */
    adminUsersRoutes(app);

    /**
     * 自己的对局（M8-3）：我的对局、回放、隐藏、弃局、删除、凭座位令牌认领老对局，见 gamesApi.ts 开头
     */
    gamesRoutes(app);

    /**
     * 热局重放（首页右侧「热局重放」Tab）：收录对局、展示最高分/先后手颜色派系/开关开启情况、重开挑战与管理员收录记录，见 hotGamesApi.ts
     */
    hotGamesRoutes(app);

    /**
     * 自制派系（M7-2）：名单、记录、派系板图，保存、传图、收录、删除。登录了才能用，见 factionApi.ts 开头
     */
    factionRoutes(app);

    /**
     * 地图工坊（DIY 地图）：名单、保存、收录、删除与修改记录，挂在 /api/maps，见 mapApi.ts
     */
    mapRoutes(app);

    /**
     * 账户（M8-1）：注册、登录、改昵称、改密码，见 accounts/accountApi.ts 开头
     */
    accountRoutes(app);

    /**
     * 能力的投稿和提案箱（M7-5）：玩家把试跑过的能力代码发上来，管理员在提案箱里看。服务器只存文字、不运行，见 proposalApi.ts 开头
     */
    proposalRoutes(app);

    /**
     * 玩家反馈悬浮球与管理员反馈表（#/admin/feedback）：玩家随时提交反馈与截图，管理员查看并标记状态与备注，见 feedbackApi.ts
     */
    feedbackRoutes(app);

    /**
     * 全服全局聊天：所有用户可见，聊天记录永久保留在 SQLite，见 globalChatApi.ts
     */
    globalChatRoutes(app);

    /**
     * 公开数据统计（顶部导航「数据统计」Tab）：仅聚合已完结对局的脱敏分数与板块数据，持久化缓存在 SQLite，见 statsApi.ts
     */
    statsRoutes(app);

    /**
     * 本地试玩「自动替我走」AI 算步接口：复用服务端已加载的 AI+ / NN-Base / fast-v14 / vnext-v3 权重为本地对局计算一步，见 localAiApi.ts
     */
    localAiRoutes(app);

    /**
     * 后台预热已启用的外置权重（fast-v14）与零导入 WASM 内核磁盘缓存（不预挂载内存，测试环境默认跳过下载）
     */
    void warmupExternalAoiAi(["fastV14"]);

    /**
     * 投稿和 GitHub 上的 PR 同步（M7-6）：GitHub Actions 每周来取一趟投稿、开成 PR，见 proposalHookApi.ts 开头。
     * 这一版启动时清单里已经有的能力，对应的投稿自动改成"已上线"（合并了 PR、部署好了就是这种情况）
     */
    proposalHookRoutes(app);
    const nowLive = proposals.markLive((key) => catalogItem(key) !== undefined);
    if (nowLive.length > 0) console.log(`投稿自动改成“已上线”：${nowLive.join("、")}`);

    /**
     * 派系挂到账户下（M8-2）：已经注册的账户，按注册时的昵称认领还没有主人的派系。只做一次
     */
    accounts.claimFactionsOnce();

    /**
     * 对局挂到账户下（M8-3）：已经注册的账户，按注册时的昵称认领老对局的座位。只做一次
     */
    accounts.claimSeatsOnce();

    /**
     * 野牛族、熔岩族（M7-3）：存档里还没有就搬进派系工坊（只搬一次），见 builtinFactions.ts
     */
    moveBuiltinFactionsOnStart(store);

    /**
     * 内置经典地图（loon lake / fjords / TM original）：存档里还没有就搬进地图工坊（只搬一次），见 builtinMaps.ts
     */
    moveBuiltinMapsOnStart(store);

    /**
     * Use @colyseus/monitor
     * If you expose it in production, make sure to protect it with a password:
     * https://docs.colyseus.io/tools/monitoring#password-protection
     */
    if (process.env.NODE_ENV !== "production") {
      app.use("/monitor", monitor());
    }

    /**
     * Use @colyseus/playground
     * (It is not recommended to expose this route in a production environment)
     */
    if (process.env.NODE_ENV !== "production") {
      app.use("/", playground());
    }
  }
});

export default server;

