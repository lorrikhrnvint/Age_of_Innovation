// 能力的投稿（M7-5 第 5 步）：和服务器打交道的几个请求。接口在后端 src/proposalApi.ts。
// 投的是试跑清单里的一份代码和一段说明；服务器只把代码当文字存着，管理员在提案箱里看。
import type { ProposalDetail, ProposalList, ProposalStatus, ProposalSubmitted, ProposalView } from "@aoi/backend/proposalApi";
import type { AbilityTexts } from "@aoi/community";
import { api } from "../../app/account.ts";

export type { ProposalDetail, ProposalStatus, ProposalView };

export const STATUS_LABEL: Record<ProposalStatus, string> = { received: "收到", doing: "在做", live: "已上线", rejected: "不做" };
export const STATUSES: ProposalStatus[] = ["received", "doing", "live", "rejected"];
/** 还没处理完的（能撤回、同一个名字再投是换新版） */
export const isOpen = (status: ProposalStatus): boolean => status === "received" || status === "doing";
/** 说明、留言最多几个字（和后端的 PROPOSAL_NOTE_MAX 一样） */
export const NOTE_MAX = 500;

/** texts：检查时收的文案（试跑清单里存着的），带上以后管理员在提案箱里能直接看措辞 */
export const submitProposal = (code: string, note: string, texts?: AbilityTexts) =>
    api<ProposalSubmitted>("POST", "/api/proposals", { code, note, ...(texts === undefined ? {} : { texts }) });
export const myProposals = async () => (await api<ProposalList>("GET", "/api/proposals/mine")).proposals;
export const proposalDetail = (id: string) => api<ProposalDetail>("GET", `/api/proposals/${id}`);
export const withdrawProposal = (id: string) => api<{ ok: true }>("DELETE", `/api/proposals/${id}`);
export const allProposals = async () => (await api<ProposalList>("GET", "/api/admin/proposals")).proposals;
export const reviewProposal = (id: string, status: ProposalStatus, reply: string) => api<ProposalView>("POST", `/api/admin/proposals/${id}`, { status, reply });

/** 让浏览器把一段文字存成文件 */
export function downloadText(name: string, text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
