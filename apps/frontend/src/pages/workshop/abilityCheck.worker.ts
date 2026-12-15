// “能力代码”页的“检查”，在后台线程（Web Worker）里跑：把上传的一份能力文件加载起来，查格式、名字、三条规矩里的字样，
// 再照它的参数表拼几个派系各打几局随机对局（packages/community 的 checkAbilityCode，和包里的测试用的是同一段）。
// 放在后台线程里有两个原因：一遍要十几秒到半分钟，放在页面的线程里会把页面卡住；
// 还没查过的代码先在这个线程里运行，这个线程有自己的一份引擎和清单，和页面上的互不相干，查坏了关掉就行。
import { checkAbilityCode, registerCommunity, type AbilityCheckReport } from "@aoi/community";

/** 页面发过来的：文件的文字；上传的文件名（贴进来的代码没有） */
export interface AbilityCheckRequest {
    code: string;
    fileName?: string;
}

/** 发回页面的：进度、结果、出错 */
export type AbilityCheckMessage =
    | { kind: "progress"; run: number; runs: number; done: number; total: number }
    | { kind: "done"; report: AbilityCheckReport }
    | { kind: "failed"; message: string };

/** 线程里的 self（前端的类型设置是按页面写的，没有线程的那一套，这里只写用到的两样） */
const scope = self as unknown as {
    onmessage: ((event: MessageEvent<AbilityCheckRequest>) => void) | null;
    postMessage: (message: AbilityCheckMessage) => void;
};

registerCommunity();

scope.onmessage = async (event) => {
    const send = (message: AbilityCheckMessage) => scope.postMessage(message);
    try {
        const report = await checkAbilityCode(event.data.code, {
            fileName: event.data.fileName,
            onProgress: (progress) => send({ kind: "progress", ...progress }),
        });
        send({ kind: "done", report });
    } catch (e) {
        send({ kind: "failed", message: e instanceof Error ? e.message : String(e) });
    }
};
