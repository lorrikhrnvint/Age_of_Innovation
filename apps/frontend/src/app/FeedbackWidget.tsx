import "../styles/feedback.css";
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { useOnline } from "../net.ts";
import { ApiError, useAccount } from "./account.ts";
import {
    FEEDBACK_CONTENT_MAX, FEEDBACK_IMAGE_MAX_BYTES, submitFeedback,
} from "./feedbackApi.ts";
import { refreshAdminFeedbackNews, useAdminFeedbackNews, useFeedbackNews } from "./feedbackNews.ts";
import { useProfile } from "./profile.ts";
import { navigate, parseRoute } from "./router.ts";

const POS_STORAGE_KEY = "aoi-feedback-fab-pos";
const FAB_SIZE = 44;
const FAB_MARGIN = 10;

interface Pos {
    x: number;
    y: number;
}

function viewportSize(): { w: number; h: number } {
    const vv = window.visualViewport;
    return {
        w: Math.round(vv?.width ?? window.innerWidth),
        h: Math.round(vv?.height ?? window.innerHeight),
    };
}

function clampPos(x: number, y: number): Pos {
    const { w, h } = viewportSize();
    const maxX = Math.max(FAB_MARGIN, w - FAB_SIZE - FAB_MARGIN);
    const maxY = Math.max(FAB_MARGIN, h - FAB_SIZE - FAB_MARGIN);
    return {
        x: Math.min(Math.max(FAB_MARGIN, Math.round(x)), maxX),
        y: Math.min(Math.max(FAB_MARGIN, Math.round(y)), maxY),
    };
}

function loadInitialPos(): Pos {
    const { w, h } = viewportSize();
    // 手机端默认稍微靠上一些，避开底部操作栏与系统手势条
    const bottomGap = w <= 640 ? 84 : 24;
    const rightGap = w <= 640 ? 14 : 20;
    const fallback = clampPos(w - FAB_SIZE - rightGap, h - FAB_SIZE - bottomGap);
    try {
        const raw = localStorage.getItem(POS_STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
        if (typeof parsed.x === "number" && typeof parsed.y === "number" && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
            return clampPos(parsed.x, parsed.y);
        }
    } catch {
        // 忽略本地存储读取异常
    }
    return fallback;
}

function savePos(pos: Pos) {
    try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {
        // 忽略本地存储写入异常
    }
}

/** 找出当前最顶层已打开的原生 <dialog>（排除反馈弹窗自身），用于：1) 将悬浮球挂载到弹窗内防 inert；2) 自动采集当前弹窗名称 */
function findTopOpenDialog(): HTMLDialogElement | null {
    const list = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]"))
        .filter((d) => d.dataset.feedbackDialog !== "1");
    return list.length > 0 ? list[list.length - 1] : null;
}

function dialogTitleOf(el: Element): string {
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
        const text = document.getElementById(labelledBy)?.textContent?.trim();
        if (text) return text;
    }
    const label = el.getAttribute("aria-label")?.trim();
    if (label) return label;
    const heading = el.querySelector("h1, h2, h3, .popover-title")?.textContent?.trim();
    if (heading) return heading;
    return "";
}

function collectFeedbackSource(activeDialog: HTMLDialogElement | null): string {
    const route = parseRoute(window.location.hash);
    const online = useOnline.getState();
    const parts: string[] = [];

    switch (route.name) {
        case "home": parts.push("首页"); break;
        case "room": {
            const phase = online.room?.roomId === route.code
                ? (online.meta?.phase === "playing" ? "对局中" : "等候室")
                : "";
            parts.push(`房间 ${route.code}${phase ? `（${phase}）` : ""}`);
            break;
        }
        case "local": parts.push("本地试玩"); break;
        case "codex":
            parts.push(["组件图鉴", route.category, route.item].filter(Boolean).join(" / "));
            break;
        case "rules":
            parts.push(["规则速查", route.book, route.page !== null ? `第 ${route.page} 页` : null].filter(Boolean).join(" / "));
            break;
        case "workshop":
            if (route.section === "maps") {
                parts.push(route.edit ? "创意工坊 / 地图工坊（编辑）" : "创意工坊 / 地图工坊");
            } else if (route.section === "factions" || route.edit || route.code) {
                parts.push(route.edit ? "创意工坊 / 派系工坊（编辑）" : route.code ? "创意工坊 / 派系工坊（能力代码）" : "创意工坊 / 派系工坊");
            } else {
                parts.push("创意工坊");
            }
            break;
        case "bp": parts.push("BP 模拟器"); break;
        case "preview": parts.push("界面预览"); break;
        case "games": parts.push("我的对局"); break;
        case "replay": parts.push(`对局回放 ${route.code}`); break;
        case "stats": parts.push("数据统计"); break;
        case "account": parts.push("账户设置"); break;
        case "users": parts.push("管理账户"); break;
        case "proposals": parts.push("提案箱"); break;
        case "feedback": parts.push("反馈表"); break;
        case "myFeedback": parts.push("我的反馈"); break;
        default: parts.push("未知页面"); break;
    }

    // 若当前在别的页面但仍连接着某个联机房间，也顺带记录房间号
    if (online.room?.roomId && !(route.name === "room" && route.code === online.room.roomId)) {
        parts.push(`已连房间 ${online.room.roomId}`);
    }

    if (activeDialog !== null) {
        const title = dialogTitleOf(activeDialog);
        parts.push(title ? `弹窗「${title}」` : "弹窗");
    } else {
        const popovers = Array.from(document.querySelectorAll('[role="dialog"]'))
            .filter((el) => el.getAttribute("data-feedback-dialog") !== "1" && el.tagName !== "DIALOG");
        const topPopover = popovers[popovers.length - 1];
        if (topPopover) {
            const title = dialogTitleOf(topPopover);
            if (title) parts.push(`弹层「${title}」`);
        }
    }

    const hash = window.location.hash || "#/";
    parts.push(hash);
    return parts.join(" · ");
}

/** 读取并按需压缩玩家上传的图片：大图或非标准手机相册格式自动等比缩放转为 JPEG，确保顺利上传 */
async function prepareImageDataUrl(file: File): Promise<{ dataUrl: string; name: string; bytes: number }> {
    const allowed = ["image/png", "image/jpeg", "image/webp", "image/gif"];
    if (file.type && !file.type.startsWith("image/")) {
        throw new Error("请选择图片文件（支持 PNG、JPG、WebP、GIF）");
    }
    const readAsDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.readAsDataURL(blob);
    });

    if (file.size <= 1.5 * 1024 * 1024 && allowed.includes(file.type)) {
        const dataUrl = await readAsDataUrl(file);
        return { dataUrl, name: file.name || "截图.png", bytes: file.size };
    }

    // 大图（例如手机高清截图）或手机 HEIC 等格式：利用 canvas 缩放并转为 JPEG
    let bitmap: ImageBitmap;
    try {
        bitmap = await createImageBitmap(file);
    } catch {
        throw new Error("暂不支持该图片格式，请上传 PNG、JPG、WebP 或 GIF 图片");
    }
    try {
        const maxSide = 1920;
        const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
        const w = Math.max(1, Math.round(bitmap.width * scale));
        const h = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("浏览器不支持压缩图片");
        ctx.drawImage(bitmap, 0, 0, w, h);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
        if (!blob) throw new Error("压缩图片失败");
        if (blob.size > FEEDBACK_IMAGE_MAX_BYTES) {
            throw new Error("图片压缩后仍超过 2 MB，请换一张小一点的图片");
        }
        const dataUrl = await readAsDataUrl(blob);
        return { dataUrl, name: file.name || "截图.jpg", bytes: blob.size };
    } finally {
        bitmap.close();
    }
}

/**
 * 全站悬浮可拖动反馈按钮（圆圈内字母 F）与反馈表单弹窗：
 *  - 挂载在 App 根节点，覆盖全部页面（首页、等候室、联机/本地对局桌面、回放、工坊、图鉴、管理页等）
 *  - 通过 MutationObserver 监听任意 <dialog open>，将悬浮球 Portal 进顶层弹窗并启用 popover="manual"，
 *    避免被原生模态 <dialog> 的 Top Layer 遮挡或 inert 锁死
 */
export function FeedbackWidget() {
    const account = useAccount((s) => s.account);
    const feedbackNews = useFeedbackNews((s) => (account !== null ? s.count : 0));
    const adminFeedbackNews = useAdminFeedbackNews((s) => (account?.admin ? s.count : 0));
    const fabNews = feedbackNews + adminFeedbackNews;
    const [pos, setPos] = useState<Pos>(loadInitialPos);
    const [dragging, setDragging] = useState(false);
    const [topDialog, setTopDialog] = useState<HTMLDialogElement | null>(() => findTopOpenDialog());
    const [open, setOpen] = useState(false);

    // 打开表单时自动采集的上下文
    const [source, setSource] = useState("");
    const [email, setEmail] = useState("");
    const [nickname, setNickname] = useState("");
    const [content, setContent] = useState("");
    const [image, setImage] = useState<{ dataUrl: string; name: string; bytes: number } | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [sent, setSent] = useState(false);

    const dialogRef = useRef<HTMLDialogElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{
        pointerId: number;
        pointerType: string;
        startClientX: number;
        startClientY: number;
        startX: number;
        startY: number;
        moved: boolean;
    } | null>(null);

    // 窗口缩放、横竖屏切换或手机地址栏收展时把悬浮球收回到可视区域内
    useEffect(() => {
        const onResize = () => setPos((p) => clampPos(p.x, p.y));
        window.addEventListener("resize", onResize);
        window.visualViewport?.addEventListener("resize", onResize);
        return () => {
            window.removeEventListener("resize", onResize);
            window.visualViewport?.removeEventListener("resize", onResize);
        };
    }, []);

    // 监听全站任意 <dialog> 的打开/关闭，动态切换悬浮球 Portal 目标
    useEffect(() => {
        const sync = () => {
            const next = findTopOpenDialog();
            setTopDialog((prev) => (prev === next ? prev : next));
        };
        const observer = new MutationObserver(sync);
        observer.observe(document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ["open"],
        });
        sync();
        return () => observer.disconnect();
    }, []);

    // 当悬浮球挂在打开的 <dialog> 内部时，通过 popover="manual" 抬升到 Top Layer 最上方，既不 inert 也不受 overflow: hidden 裁剪
    useEffect(() => {
        const el = popoverRef.current;
        if (!el || topDialog === null || open) return;
        const show = () => {
            try {
                if (typeof el.showPopover === "function" && !el.matches(":popover-open")) {
                    el.showPopover();
                }
            } catch {
                // 不支持 Popover API 的旧浏览器直接走 position: fixed 兜底
            }
        };
        show();
        return () => {
            try {
                if (typeof el.hidePopover === "function" && el.matches(":popover-open")) {
                    el.hidePopover();
                }
            } catch {
                // 忽略已卸载节点的异常
            }
        };
    }, [topDialog, open]);

    // 控制反馈表单 <dialog> 的 showModal / close（桌面端自动聚焦正文框；手机触屏不自动拉起软键盘遮挡页面）
    useEffect(() => {
        const d = dialogRef.current;
        if (!d) return;
        if (open && !d.open) {
            d.showModal();
            if (window.matchMedia?.("(pointer: fine)").matches) {
                requestAnimationFrame(() => textareaRef.current?.focus());
            }
        }
        if (!open && d.open) d.close();
    }, [open]);

    const openForm = () => {
        const account = useAccount.getState().account;
        const profileName = useProfile.getState().nickname;
        setSource(collectFeedbackSource(findTopOpenDialog()));
        setEmail(account?.email ?? "");
        setNickname(account?.nickname || profileName || "");
        setError(null);
        setSent(false);
        setOpen(true);
    };

    const closeForm = () => {
        setOpen(false);
        setError(null);
        if (sent) {
            setContent("");
            setImage(null);
            setSent(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    };

    const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
            pointerId: e.pointerId,
            pointerType: e.pointerType,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startX: pos.x,
            startY: pos.y,
            moved: false,
        };
    };

    const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        e.stopPropagation();
        const dx = e.clientX - d.startClientX;
        const dy = e.clientY - d.startClientY;
        const threshold = d.pointerType === "touch" ? 8 : 5;
        if (!d.moved && Math.hypot(dx, dy) > threshold) {
            d.moved = true;
            setDragging(true);
        }
        if (d.moved) {
            setPos(clampPos(d.startX + dx, d.startY + dy));
        }
    };

    const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        e.stopPropagation();
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
        }
        const wasDragged = d.moved;
        dragRef.current = null;
        setDragging(false);
        if (wasDragged) {
            const finalPos = clampPos(d.startX + (e.clientX - d.startClientX), d.startY + (e.clientY - d.startClientY));
            setPos(finalPos);
            savePos(finalPos);
        } else {
            openForm();
        }
    };

    const handleImageFile = async (file: File | null | undefined) => {
        if (!file) return;
        setError(null);
        try {
            const prepared = await prepareImageDataUrl(file);
            setImage(prepared);
        } catch (err) {
            setError(err instanceof Error ? err.message : "图片处理失败");
        }
    };

    const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        void handleImageFile(file);
    };

    const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
        const items = e.clipboardData?.items;
        if (!items) return;
        for (const item of items) {
            if (item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file) {
                    e.preventDefault();
                    void handleImageFile(file);
                    return;
                }
            }
        }
    };

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        const trimmed = content.trim();
        if (trimmed === "") {
            setError("请填写反馈内容");
            return;
        }
        if ([...trimmed].length > FEEDBACK_CONTENT_MAX) {
            setError(`反馈内容最多 ${FEEDBACK_CONTENT_MAX} 字`);
            return;
        }
        setSubmitting(true);
        setError(null);
        try {
            await submitFeedback({
                source,
                email,
                nickname,
                content: trimmed,
                ...(image !== null ? { imageDataUrl: image.dataUrl } : {}),
            });
            setSent(true);
            setContent("");
            setImage(null);
            if (fileInputRef.current) fileInputRef.current.value = "";
            if (account?.admin) void refreshAdminFeedbackNews();
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "提交失败，请稍后再试");
        } finally {
            setSubmitting(false);
        }
    };

    const contentLen = [...content].length;
    const fabNewsHint = [
        feedbackNews > 0 ? `我的反馈有 ${feedbackNews} 条更新` : "",
        adminFeedbackNews > 0 ? `反馈表有 ${adminFeedbackNews} 条新反馈` : "",
    ].filter(Boolean).join("；");

    const fabButton = (
        <button
            type="button"
            className={dragging ? "fb-fab is-dragging" : "fb-fab"}
            style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
            aria-label={fabNews > 0 ? `提交反馈（${fabNewsHint}）` : "提交反馈"}
            title={fabNews > 0 ? `反馈（${fabNewsHint}；点击打开，按住可拖动）` : "反馈（点击打开，按住可拖动）"}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onClick={(e) => e.stopPropagation()}
        >
            <span className="fb-fab-ring" aria-hidden>F</span>
            {fabNews > 0 && <span className="fb-fab-dot" aria-hidden>{fabNews > 9 ? "9+" : fabNews}</span>}
        </button>
    );

    const portalTarget = topDialog ?? document.body;

    return (
        <>
            {!open && createPortal(
                topDialog !== null ? (
                    <div
                        ref={popoverRef}
                        popover="manual"
                        className="fb-fab-popover"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {fabButton}
                    </div>
                ) : fabButton,
                portalTarget,
            )}

            <dialog
                ref={dialogRef}
                data-feedback-dialog="1"
                className="site-dialog fb-dialog"
                aria-labelledby="fb-dialog-title"
                onCancel={(e) => { e.preventDefault(); closeForm(); }}
                onClick={(e) => {
                    e.stopPropagation();
                    if (e.target === dialogRef.current) closeForm();
                }}
            >
                <div className="fb-box">
                    <header className="fb-head">
                        <h2 id="fb-dialog-title">意见与问题反馈</h2>
                        <div className="fb-head-right">
                            {account !== null && (
                                <button
                                    type="button"
                                    className={feedbackNews > 0 ? "fb-mine-link has-news" : "fb-mine-link"}
                                    onClick={() => {
                                        closeForm();
                                        navigate({ name: "myFeedback" });
                                    }}
                                >
                                    我的反馈{feedbackNews > 0 ? <span className="fb-mine-badge">{feedbackNews > 99 ? "99+" : feedbackNews}</span> : " →"}
                                </button>
                            )}
                            {account?.admin && (
                                <button
                                    type="button"
                                    className={adminFeedbackNews > 0 ? "fb-mine-link has-news" : "fb-mine-link"}
                                    onClick={() => {
                                        closeForm();
                                        navigate({ name: "feedback" });
                                    }}
                                >
                                    反馈表{adminFeedbackNews > 0 ? <span className="fb-mine-badge">{adminFeedbackNews > 99 ? "99+" : adminFeedbackNews}</span> : " →"}
                                </button>
                            )}
                            <button type="button" className="fb-close" aria-label="关闭" onClick={closeForm}>×</button>
                        </div>
                    </header>

                    {sent ? (
                        <div className="fb-done">
                            <p className="fb-done-title">反馈已提交，感谢你的反馈！</p>
                            <p className="fb-done-sub">管理员会在后台反馈表中查看并跟进处理{account !== null ? "，状态更新或有管理员留言时会在「我的反馈」提示你" : ""}。</p>
                            <div className="fb-actions">
                                {account !== null && (
                                    <button type="button" className="ui-btn" onClick={() => { closeForm(); navigate({ name: "myFeedback" }); }}>
                                        查看我的反馈
                                    </button>
                                )}
                                <button type="button" className="ui-btn" onClick={() => setSent(false)}>继续提交</button>
                                <button type="button" className="ui-btn ui-btn-primary" onClick={closeForm}>完成</button>
                            </div>
                        </div>
                    ) : (
                        <form className="fb-form" onSubmit={(e) => void onSubmit(e)}>
                            <div className="fb-meta">
                                <label className="fb-field">
                                    <span>反馈提交来源</span>
                                    <input className="field-input fb-readonly" value={source} readOnly />
                                </label>
                                <div className="fb-meta-row">
                                    <label className="fb-field">
                                        <span>玩家昵称</span>
                                        <input className="field-input fb-readonly" value={nickname || "未设置"} readOnly />
                                    </label>
                                    <label className="fb-field">
                                        <span>玩家邮箱</span>
                                        <input className="field-input fb-readonly" value={email || "未登录"} readOnly />
                                    </label>
                                </div>
                            </div>

                            <label className="fb-field">
                                <span className="fb-label-row">
                                    <b>反馈内容 <em>*</em></b>
                                    <small className={contentLen > FEEDBACK_CONTENT_MAX ? "fb-over" : ""}>
                                        {contentLen} / {FEEDBACK_CONTENT_MAX}
                                    </small>
                                </span>
                                <textarea
                                    ref={textareaRef}
                                    className="field-input fb-textarea"
                                    rows={5}
                                    maxLength={FEEDBACK_CONTENT_MAX}
                                    required
                                    placeholder="请描述遇到的问题、复现步骤或功能建议（最多 300 字）"
                                    value={content}
                                    onChange={(e) => setContent(e.target.value)}
                                    onPaste={onPaste}
                                />
                            </label>

                            <div className="fb-field">
                                <span className="fb-label-row">
                                    <span>附加图片（选填）</span>
                                    <small>支持相册/截图，最大 2 MB</small>
                                </span>
                                <div className="fb-upload-row">
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept="image/*"
                                        className="fb-file-input"
                                        onChange={onFileChange}
                                    />
                                    <button
                                        type="button"
                                        className="ui-btn ui-btn-sm"
                                        onClick={() => fileInputRef.current?.click()}
                                    >
                                        {image ? "更换图片" : "选择图片"}
                                    </button>
                                    {image && (
                                        <button
                                            type="button"
                                            className="ui-btn ui-btn-sm ui-btn-quiet"
                                            onClick={() => {
                                                setImage(null);
                                                if (fileInputRef.current) fileInputRef.current.value = "";
                                            }}
                                        >
                                            移除
                                        </button>
                                    )}
                                </div>
                                {image && (
                                    <div className="fb-preview">
                                        <img src={image.dataUrl} alt="待上传的反馈图片预览" />
                                        <span className="fb-preview-meta">
                                            {image.name}（{Math.max(1, Math.round(image.bytes / 1024))} KB）
                                        </span>
                                    </div>
                                )}
                            </div>

                            {error !== null && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}

                            <div className="fb-actions">
                                <button type="button" className="ui-btn ui-btn-quiet" onClick={closeForm} disabled={submitting}>取消</button>
                                <button
                                    type="submit"
                                    className="ui-btn ui-btn-primary"
                                    disabled={submitting || content.trim() === "" || contentLen > FEEDBACK_CONTENT_MAX}
                                >
                                    {submitting ? "正在提交…" : "提交反馈"}
                                </button>
                            </div>
                        </form>
                    )}
                </div>
            </dialog>
        </>
    );
}
