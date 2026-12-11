// 玩家自己的名字：存在浏览器里，导航栏右上角显示，点一下可以改。
// 开房间、加入房间都要用名字。还没起名字时，requireName 先弹出起名字的小框，填好了再接着做。
// 登录了（M8-1）就用账户的昵称，不再用这里存的名字（账户见 account.ts）
import { create } from "zustand";
import { requireLogin, useAccount } from "./account.ts";

const NICKNAME_KEY = "aoi-nickname";
/** 第一次打开、点了"先逛逛"以后，这个标签页里不再自动弹 */
const SKIPPED_KEY = "aoi-name-skipped";

function load(key: string, storage: Storage): string {
    try {
        return storage.getItem(key) ?? "";
    } catch {
        return "";
    }
}

function save(key: string, value: string, storage: Storage) {
    try {
        storage.setItem(key, value);
    } catch {
        // 浏览器不让存就算了：下次打开再问一次名字
    }
}

interface Profile {
    nickname: string;
    /** 起名字的小框开着吗 */
    asking: boolean;
    /** 名字填好以后要接着做的事（比如"开房间"） */
    then: (() => void) | null;
}

export const useProfile = create<Profile>(() => ({ nickname: load(NICKNAME_KEY, localStorage), asking: false, then: null }));

export const NICKNAME_MAX = 12;

/** 保存名字，关上小框，接着做刚才要做的事 */
export function setNickname(name: string) {
    const nickname = name.trim().slice(0, NICKNAME_MAX);
    if (nickname === "") return;
    save(NICKNAME_KEY, nickname, localStorage);
    const { then } = useProfile.getState();
    useProfile.setState({ nickname, asking: false, then: null });
    then?.();
}

/** 打开小框改名字 */
export function askName() {
    useProfile.setState({ asking: true, then: null });
}

/** 关上小框，不改名字（第一次打开时就是"先逛逛"） */
export function closeNameDialog() {
    save(SKIPPED_KEY, "1", sessionStorage);
    useProfile.setState({ asking: false, then: null });
}

/** 联机（开房间、进房间）：M8-3 起要登录。登着直接做，用账户的昵称；没登录先弹登录框，登好了接着做 */
export function requireName(action: (nickname: string) => void) {
    const account = useAccount.getState().account;
    if (account !== null) return action(account.nickname);
    return requireLogin((a) => action(a.nickname), "联机要先登录。还没有账户就注册一个：昵称填你以前用的名字，老对局会归过来");
}

/** 没登录时起的名字（M8-3 以前联机用；现在只剩"本地试玩"之类不联机的地方用） */
export function requireLocalName(action: (nickname: string) => void) {
    const { nickname } = useProfile.getState();
    if (nickname !== "") action(nickname);
    else useProfile.setState({ asking: true, then: () => action(useProfile.getState().nickname) });
}

/** 刚打开网站、还没起过名字、这个标签页里也没点过"先逛逛"：问一次名字 */
export function askNameOnFirstVisit() {
    // 存着登录令牌：等"我是谁"问回来，不用问名字
    const { account, checking } = useAccount.getState();
    if (account !== null || checking) return;
    const { nickname, asking } = useProfile.getState();
    if (nickname === "" && !asking && load(SKIPPED_KEY, sessionStorage) === "") askName();
}
