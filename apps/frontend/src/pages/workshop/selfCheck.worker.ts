// 派系工坊的"自检"，在后台线程（Web Worker）里跑：让一个派系打十几局随机对局，看会不会把游戏弄坏（acceptFaction）。
// 一遍要十来秒，放在页面的线程里会把页面卡住，所以单独开一个线程。
// 这个线程有自己的一份引擎和登记表，和页面上的互不相干：进来先登记内置的民间派系，再登记这次要查的派系记录。
// 派系用了试跑的能力（M7-5，上传的人存在自己浏览器里的能力代码）：页面把那几份代码一起发过来，这里先登记它们。
import { acceptFaction, loadAbility, registerAbility, registerCommunity, registerRecord, type AcceptReport } from "@aoi/community";
import type { SetupOptions } from "@aoi/engine/aoi";

/** 页面发过来的：要查的派系记录（规整过的），和要一起开的开关；abilities 是这个派系用到的试跑能力的代码 */
export interface SelfCheckRequest {
    record: unknown;
    options: Partial<Omit<SetupOptions, "playerCount" | "setupMode" | "communityFactions">>;
    abilities?: string[];
}

/** 发回页面的：进度、结果、出错 */
export type SelfCheckMessage =
    | { kind: "progress"; done: number; total: number }
    | { kind: "done"; report: AcceptReport }
    | { kind: "failed"; message: string };

/** 线程里的 self（前端的类型设置是按页面写的，没有线程的那一套，这里只写用到的两样） */
const scope = self as unknown as {
    onmessage: ((event: MessageEvent<SelfCheckRequest>) => void) | null;
    postMessage: (message: SelfCheckMessage) => void;
};

registerCommunity();

scope.onmessage = async (event) => {
    const send = (message: SelfCheckMessage) => scope.postMessage(message);
    try {
        for (const code of event.data.abilities ?? []) {
            const loaded = await loadAbility(code);
            if (loaded.file === null) throw new Error(`有一项试跑的能力加载不了：${loaded.problems.join("；")}`);
            registerAbility(loaded.file, { trial: true });
        }
        const id = registerRecord(event.data.record);
        const report = acceptFaction(id, {
            options: event.data.options,
            // 种子每次一样：同一个派系查两遍结果一样，出了错可以照着重现
            seed: "workshop",
            onProgress: (done, total) => send({ kind: "progress", done, total }),
        });
        send({ kind: "done", report });
    } catch (e) {
        send({ kind: "failed", message: e instanceof Error ? e.message : String(e) });
    }
};
