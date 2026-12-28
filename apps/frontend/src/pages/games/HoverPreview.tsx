// 统计表格第一列的缩略图与鼠标悬停详情浮层（Portal 固定定位，不被横向滚动容器或吸顶表头裁剪）。
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type ThumbShape = "portrait" | "tile" | "tall" | "square";

export interface HoverTag {
    text: string;
    tone?: "diy" | "ext" | "warn" | "neutral";
}

export interface HoverSection {
    heading: string;
    lines: string[];
}

export interface HoverDetailData {
    title: string;
    subtitle?: string;
    colorDot?: string;
    tags?: HoverTag[];
    img?: string;
    shape?: ThumbShape;
    /** 人物头像在派系板上的焦点坐标（0~1），仅 portrait 缩略图裁切使用 */
    focus?: [number, number];
    /** 缩略图加载失败时的简短占位文字（如 "#35" 或首字） */
    fallbackText?: string;
    lines?: string[];
    sections?: HoverSection[];
}

// 记录已确认加载失败的图片 URL，避免反复闪烁破损图标
const FAILED_URLS = new Set<string>();

export function ItemThumb({
    src, shape = "tile", focus, fallbackText, color,
}: {
    src?: string;
    shape?: ThumbShape;
    focus?: [number, number];
    fallbackText: string;
    color?: string;
}) {
    const [failed, setFailed] = useState(() => !src || FAILED_URLS.has(src));

    useEffect(() => {
        setFailed(!src || FAILED_URLS.has(src));
    }, [src]);

    if (!src || failed) {
        return (
            <span
                className={`pstats-thumb pstats-thumb-${shape} is-fallback`}
                style={color ? { borderColor: color } : undefined}
                aria-hidden
            >
                <b>{fallbackText}</b>
            </span>
        );
    }

    if (shape === "portrait") {
        const [fx, fy] = focus ?? [0.52, 0.5];
        const posX = ((fx * 2.27 - 0.5) / 1.27) * 100;
        const posY = ((fy * 2.24 - 0.5) / 1.24) * 100;
        return (
            <span
                className="pstats-thumb pstats-thumb-portrait"
                style={{ backgroundImage: `url(${src})`, backgroundPosition: `${posX.toFixed(1)}% ${posY.toFixed(1)}%` }}
                aria-hidden
            >
                <img
                    className="pstats-thumb-probe"
                    src={src}
                    alt=""
                    loading="lazy"
                    onError={() => {
                        FAILED_URLS.add(src);
                        setFailed(true);
                    }}
                />
            </span>
        );
    }

    return (
        <span
            className={`pstats-thumb pstats-thumb-${shape}`}
            style={color ? { borderColor: color } : undefined}
            aria-hidden
        >
            <img
                src={src}
                alt=""
                loading="lazy"
                draggable={false}
                onError={() => {
                    FAILED_URLS.add(src);
                    setFailed(true);
                }}
            />
        </span>
    );
}

interface AnchorRect {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

export function FirstColWithPreview({
    detail, children, indent = false,
}: {
    detail: HoverDetailData;
    children: ReactNode;
    indent?: boolean;
}) {
    const [anchor, setAnchor] = useState<AnchorRect | null>(null);

    useEffect(() => {
        if (anchor === null) return;
        const close = () => setAnchor(null);
        window.addEventListener("scroll", close, true);
        return () => window.removeEventListener("scroll", close, true);
    }, [anchor]);

    const openFrom = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        setAnchor({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    };

    const fallback = detail.fallbackText ?? ([...detail.title.replace(/^#/, "")][0] ?? "?");

    return (
        <div
            className={indent ? "pstats-firstcol is-indent" : "pstats-firstcol"}
            onMouseEnter={(e) => openFrom(e.currentTarget)}
            onMouseLeave={() => setAnchor(null)}
            onFocus={(e) => {
                if (e.target === e.currentTarget) openFrom(e.currentTarget);
            }}
            onBlur={() => setAnchor(null)}
        >
            <ItemThumb
                src={detail.img}
                shape={detail.shape}
                focus={detail.focus}
                fallbackText={fallback}
                color={detail.colorDot}
            />
            <div className="pstats-firstcol-body">{children}</div>
            {anchor !== null && <HoverDetailPopover detail={detail} anchor={anchor} />}
        </div>
    );
}

/** 任意单元格悬停展示详情浮层（用于跨版本对比矩阵中悬停某个版本分值格） */
export function HoverZone({
    detail, className, children,
}: {
    detail: HoverDetailData;
    className?: string;
    children: ReactNode;
}) {
    const [anchor, setAnchor] = useState<AnchorRect | null>(null);
    useEffect(() => {
        if (anchor === null) return;
        const close = () => setAnchor(null);
        window.addEventListener("scroll", close, true);
        return () => window.removeEventListener("scroll", close, true);
    }, [anchor]);

    return (
        <span
            className={className ? `pstats-hover-zone ${className}` : "pstats-hover-zone"}
            onMouseEnter={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setAnchor({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
            }}
            onMouseLeave={() => setAnchor(null)}
        >
            {children}
            {anchor !== null && <HoverDetailPopover detail={detail} anchor={anchor} />}
        </span>
    );
}

function HoverDetailPopover({ detail, anchor }: { detail: HoverDetailData; anchor: AnchorRect }) {
    const [imgFailed, setImgFailed] = useState(() => !detail.img || FAILED_URLS.has(detail.img));
    useEffect(() => {
        setImgFailed(!detail.img || FAILED_URLS.has(detail.img));
    }, [detail.img]);

    if (typeof document === "undefined") return null;
    const host = document.querySelector(".site") ?? document.body;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(370, vw - 24);
    // 优先摆在第一列右侧，放不下时退到下方/上方靠左对齐
    let left = anchor.right + 12;
    if (left + cardW > vw - 12) {
        left = Math.max(12, Math.min(anchor.left, vw - cardW - 12));
    }
    const placeBelow = anchor.top < vh * 0.52;
    const posStyle = placeBelow
        ? { left, top: Math.min(vh - 80, Math.max(12, anchor.top - 6)), maxHeight: `${Math.max(220, vh - Math.max(12, anchor.top) - 18)}px` }
        : { left, bottom: Math.max(12, vh - anchor.bottom - 6), maxHeight: `${Math.max(220, anchor.bottom - 18)}px` };

    const showImg = Boolean(detail.img && !imgFailed);
    const shape = detail.shape ?? "tile";

    return createPortal(
        <aside className="pstats-pop" style={{ width: cardW, ...posStyle }} role="tooltip">
            {showImg && (
                <div className={`pstats-pop-art is-${shape}`}>
                    <img
                        src={detail.img}
                        alt={detail.title}
                        draggable={false}
                        onError={() => {
                            if (detail.img) FAILED_URLS.add(detail.img);
                            setImgFailed(true);
                        }}
                    />
                </div>
            )}
            <div className="pstats-pop-head">
                <div className="pstats-pop-title-row">
                    {detail.colorDot && <i className="pstats-color-dot" style={{ background: detail.colorDot }} aria-hidden />}
                    <b>{detail.title}</b>
                    {detail.tags?.map((t) => (
                        <span
                            key={t.text}
                            className={
                                t.tone === "diy" ? "ui-tag is-diy"
                                    : t.tone === "ext" ? "ui-tag is-ext"
                                    : t.tone === "warn" ? "ui-tag pstats-unadopted"
                                    : "ui-tag"
                            }
                        >
                            {t.text}
                        </span>
                    ))}
                </div>
                {detail.subtitle && <small className="pstats-pop-sub">{detail.subtitle}</small>}
            </div>

            {detail.lines && detail.lines.length > 0 && (
                <ul className="pstats-pop-lines">
                    {detail.lines.map((line, i) => <li key={i}>{line}</li>)}
                </ul>
            )}

            {detail.sections && detail.sections.length > 0 && (
                <div className="pstats-pop-sections">
                    {detail.sections.map((sec) => (
                        <div key={sec.heading} className="pstats-pop-sec">
                            <h4>{sec.heading}</h4>
                            <ul className="pstats-pop-lines">
                                {sec.lines.map((line, i) => <li key={i}>{line}</li>)}
                            </ul>
                        </div>
                    ))}
                </div>
            )}
        </aside>,
        host,
    );
}
