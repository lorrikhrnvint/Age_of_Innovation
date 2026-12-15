// 民间派系（M7-1）：把 packages/community 里的派系登记进引擎。后端只有这一处引用那个包的登记函数。
// 开局（rooms/GameRoom.ts）、重放存档（rooms/replay.ts、admin.ts）之前都要先登记，所以这几个文件都引用了这里
import { factionModule, type FactionId, type Json } from "@aoi/engine/aoi";
import { registerCommunity, registerRecord } from "@aoi/community";

registerCommunity();

/**
 * 自制派系（M7-2）：把几份派系记录登记进引擎，返回它们的编号（u-…，由内容算出来）。
 * 开局时登记的是从数据库读出来的记录；读存档、重放时登记的是抄在那一局开局设置里的快照（customFactions），
 * 所以派系后来被改、被删，老对局照样能读。同一份记录登记多少次都一样。有一份不合法就抛错
 */
export function registerCustomFactions(records: readonly Json[] | undefined): FactionId[] {
    return (records ?? []).map((record) => registerRecord(record));
}

/**
 * 自制派系（编号 u-…）的名字，给列表用（对局列表、首页正在进行的对局）：网页没登记过这个派系时，靠它显示名字而不是编号。
 * 要在这个派系登记以后问（重放、开局之前都登记过）。编号由记录的内容算出来，同一个编号就是同一份记录、同一个名字。
 * 官方派系、内置的民间派系返回 null：网页自己认得
 */
export function customFactionName(id: FactionId | null | undefined): string | null {
    return id != null && id.startsWith("u-") ? factionModule(id)?.text.name ?? null : null;
}
