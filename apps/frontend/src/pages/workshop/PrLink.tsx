import type { ProposalPr } from "./proposals.ts";

const STATE_LABEL: Record<ProposalPr["state"], string> = { open: "开着", merged: "合并了", closed: "关掉了" };

/**
 * 一份投稿在 GitHub 上的那条 PR（M7-6）：编号、状态，点了在新标签页里打开。
 * 网址是服务器核对过的（只能是 github.com 上一条 PR 的网址），这里再看一眼开头，不对就只写字、不做成链接
 */
export function PrLink({ pr }: { pr: ProposalPr }) {
    const text = `GitHub 上的 PR #${pr.number}（${STATE_LABEL[pr.state]}）`;
    if (!pr.url.startsWith("https://github.com/")) return <span>{text}</span>;
    return <a href={pr.url} target="_blank" rel="noreferrer noopener">{text}</a>;
}
