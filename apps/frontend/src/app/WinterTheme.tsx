import { useEffect, useRef } from "react";
import { toggleThemeMode, toggleWinterSnow, useTheme } from "./theme.ts";

/** 六角雪花小图标 */
function SnowflakeIcon() {
    return (
        <svg className="winter-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
            <path d="M8 1.5v13M2.37 4.75l11.26 6.5M13.63 4.75l-11.26 6.5" />
            <circle cx="8" cy="8" r="1.6" fill="none" />
        </svg>
    );
}

/**
 * 网站外壳导航栏（Shell）上的冬日主题胶囊开关：
 * - 左半边一键切换「冬日主题（初雪书卷）」与「经典深色原版」
 * - 冬日开启时，右半边可一键切换外围页面的「飘雪 / 静雪」（对局桌面内默认始终静雪）
 */
export function ShellThemeSwitch() {
    const mode = useTheme((s) => s.mode);
    const snow = useTheme((s) => s.snow);
    const isWinter = mode === "winter";

    return (
        <div className={isWinter ? "winter-switch is-winter" : "winter-switch"} role="group" aria-label="界面主题">
            <button
                type="button"
                className="winter-switch-main"
                onClick={toggleThemeMode}
                aria-pressed={isWinter}
                title={isWinter ? "当前：初雪书卷冬日主题（点击切回经典深色）" : "当前：经典深色（点击开启初雪书卷冬日主题）"}
            >
                <SnowflakeIcon />
                <span>{isWinter ? "冬日" : "经典"}</span>
            </button>
            {isWinter && (
                <button
                    type="button"
                    className={snow ? "winter-switch-snow is-on" : "winter-switch-snow"}
                    onClick={toggleWinterSnow}
                    aria-pressed={snow}
                    title={snow ? "外围页面动态飘雪已开启（对局桌面内自动静雪，点击关闭飘雪）" : "动态飘雪已关闭（点击开启外围页面飘雪）"}
                >
                    {snow ? "飘雪" : "静雪"}
                </button>
            )}
        </div>
    );
}

/**
 * 对局桌面顶栏（Table.tsx）里的紧凑主题按钮：
 * 对局桌面内始终不播放飘雪粒子（防干扰），这里只需一键切换「冬日 / 经典」配色。
 */
export function TableThemeButton() {
    const mode = useTheme((s) => s.mode);
    const isWinter = mode === "winter";

    return (
        <button
            type="button"
            className={isWinter ? "btn winter-table-btn is-winter" : "btn winter-table-btn"}
            onClick={toggleThemeMode}
            aria-pressed={isWinter}
            title={isWinter ? "冬日主题（局内静雪）已开启，点击切回经典深色" : "点击开启初雪书卷冬日主题"}
        >
            <SnowflakeIcon />
            <span>{isWinter ? "冬日" : "经典"}</span>
        </button>
    );
}

/**
 * 外围页面（Shell）轻柔飘雪背景层：
 * - 仅在冬日主题开启、飘雪开关开启、且系统未开启 prefers-reduced-motion 时运行
 * - 挂载在 Shell 外壳中，对局桌面（Table）不挂载该组件，确保对局内绝对静止零干扰
 * - 页面切到后台标签页时自动暂停绘制，零额外耗电
 */
export function WinterSnow() {
    const mode = useTheme((s) => s.mode);
    const snow = useTheme((s) => s.snow);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    const active = mode === "winter" && snow;

    useEffect(() => {
        if (!active) return;
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
        if (reduced.matches) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        let width = 0;
        let height = 0;
        let dpr = 1;

        const resize = () => {
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = window.innerWidth;
            height = window.innerHeight;
            canvas.width = Math.floor(width * dpr);
            canvas.height = Math.floor(height * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        resize();
        window.addEventListener("resize", resize);

        const count = width < 720 ? 32 : 56;
        const flakes = Array.from({ length: count }, () => ({
            x: Math.random() * width,
            y: Math.random() * height,
            r: 1.2 + Math.random() * 2.5,
            vy: 0.32 + Math.random() * 0.68,
            vx: -0.22 + Math.random() * 0.44,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.28 + Math.random() * 0.46,
            crystal: Math.random() < 0.16,
        }));

        let raf = 0;
        const drawCrystal = (x: number, y: number, r: number, alpha: number) => {
            ctx.save();
            ctx.translate(x, y);
            ctx.strokeStyle = `rgba(104, 158, 212, ${(alpha * 0.78).toFixed(2)})`;
            ctx.lineWidth = 1.1;
            ctx.lineCap = "round";
            const arm = r * 2.1;
            for (let i = 0; i < 3; i++) {
                ctx.beginPath();
                ctx.moveTo(-arm, 0);
                ctx.lineTo(arm, 0);
                ctx.stroke();
                ctx.rotate(Math.PI / 3);
            }
            ctx.restore();
        };

        const tick = () => {
            if (document.hidden) {
                raf = 0;
                return;
            }
            ctx.clearRect(0, 0, width, height);
            for (const f of flakes) {
                f.phase += 0.014;
                f.y += f.vy;
                f.x += f.vx + Math.sin(f.phase) * 0.28;
                if (f.y > height + 8) {
                    f.y = -8;
                    f.x = Math.random() * width;
                }
                if (f.x < -8) f.x = width + 8;
                if (f.x > width + 8) f.x = -8;

                if (f.crystal && f.r > 2.4) {
                    drawCrystal(f.x, f.y, f.r, f.alpha);
                } else {
                    // 外圈极淡冰蓝柔光 + 内核雪白点，保证在浅色冰雾底与地图横幅上都柔和可见
                    ctx.beginPath();
                    ctx.arc(f.x, f.y, f.r + 0.9, 0, Math.PI * 2);
                    ctx.fillStyle = `rgba(120, 170, 218, ${(f.alpha * 0.36).toFixed(2)})`;
                    ctx.fill();

                    ctx.beginPath();
                    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
                    ctx.fillStyle = `rgba(255, 255, 255, ${(f.alpha * 0.92).toFixed(2)})`;
                    ctx.fill();
                }
            }
            raf = requestAnimationFrame(tick);
        };

        const onVis = () => {
            if (!document.hidden && raf === 0 && !reduced.matches) {
                raf = requestAnimationFrame(tick);
            }
        };
        const onMotionChange = () => {
            if (reduced.matches && raf !== 0) {
                cancelAnimationFrame(raf);
                raf = 0;
                ctx.clearRect(0, 0, width, height);
            } else if (!reduced.matches && !document.hidden && raf === 0) {
                raf = requestAnimationFrame(tick);
            }
        };

        document.addEventListener("visibilitychange", onVis);
        reduced.addEventListener("change", onMotionChange);
        raf = requestAnimationFrame(tick);

        return () => {
            if (raf !== 0) cancelAnimationFrame(raf);
            window.removeEventListener("resize", resize);
            document.removeEventListener("visibilitychange", onVis);
            reduced.removeEventListener("change", onMotionChange);
        };
    }, [active]);

    if (!active) return null;
    return <canvas ref={canvasRef} className="winter-snow" aria-hidden />;
}
