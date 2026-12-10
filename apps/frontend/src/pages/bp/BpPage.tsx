import "./bp.css";
import { useEffect, useState } from "react";
import { Shell } from "../../app/Shell.tsx";

// #/bp：BP 模拟器。@月海 做的单文件网页，原样放在 iframe 里，网站这边只加一条标题栏写明出处。
// 文件由 tools/assets/make_bp_simulator.py 从 素材/大创造时代BP模拟器.html 生成到 public/game-assets/
// （里面有官方美术，和别的贴图一样不提交，部署时跟着网页上去）。
const SRC = `${import.meta.env.BASE_URL}game-assets/bp-simulator.html`;

export function BpPage() {
    const [missing, setMissing] = useState(false);

    // 文件不在时服务器（Caddy 的 try_files、Vite）会回网站首页：先读开头一小段看看是不是首页，是就换成提示。
    // （iframe 加了沙箱以后读不到里面的内容，所以不在 onLoad 里看）
    useEffect(() => {
        let live = true;
        fetch(SRC, { headers: { Range: "bytes=0-4095" } })
            .then((r) => r.text())
            .then((head) => { if (live && head.includes('id="root"')) setMissing(true); })
            .catch(() => { /* 读不到就当它正常 */ });
        return () => { live = false; };
    }, []);

    return (
        <Shell wide>
            <div className="bp-page">
                <div className="bp-head">
                    <h1>BP 模拟器</h1>
                    <span className="bp-credit">来自 @月海</span>
                    <span className="muted bp-sub">摆池设置、BP 顺序建议、逐步走选秀</span>
                    <a className="ui-btn ui-btn-quiet bp-open" href={SRC} target="_blank" rel="noreferrer">新窗口打开 ↗</a>
                </div>
                {missing ? (
                    <section className="ui-panel bp-missing">
                        <h2>缺少 BP 模拟器文件</h2>
                        <p className="muted">
                            把月海的 <code>大创造时代BP模拟器.html</code> 放进 <code>素材/</code>，在仓库根目录运行
                            <code>python3 tools/assets/make_bp_simulator.py</code>，再刷新这一页。
                        </p>
                    </section>
                ) : (
                    // 沙箱（sandbox）：它是别人做的网页，只让它跑脚本、弹提示框，读不到网站存在浏览器里的东西（比如登录令牌）。
                    // 部署以后服务器也给这个文件加了同样的沙箱（Caddyfile.template），点"新窗口打开"也一样
                    <iframe className="bp-frame" src={SRC} title="BP 模拟器（来自 @月海）" sandbox="allow-scripts allow-modals" />
                )}
            </div>
        </Shell>
    );
}
