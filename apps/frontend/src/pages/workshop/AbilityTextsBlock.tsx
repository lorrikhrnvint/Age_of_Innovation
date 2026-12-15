// 一项能力“让玩家看到的字”（M7-5）：检查的那几局里出现过的行动按钮、决定面板的标题和选项、日志里的那一行、
// 玩家卡片上的几行、能力说明（packages/community 的 AbilityTexts，检查时收的）。
// 三处用：“能力代码”页的检查结果和试跑清单（作者自己看）、提案箱（管理员不读代码就能看措辞）。
import { countAbilityTexts, type AbilityTexts } from "@aoi/community";

/** 行动面板一行大约放得下几个字：再长就换行了，标出来提醒 */
const LONG = 24;
const lengthOf = (text: string) => [...text].length;

function Lines({ items, long = false }: { items: readonly string[]; long?: boolean }) {
    return (
        <ul>
            {items.map((text) => (
                <li key={text}>
                    {text}
                    {long && lengthOf(text) > LONG && <small className="ac-texts-long">{lengthOf(text)} 个字，按钮上会换行</small>}
                </li>
            ))}
        </ul>
    );
}

export function AbilityTextsBlock({ texts }: { texts: AbilityTexts }) {
    const shown = texts.actions.length + texts.decisions.length + texts.events.length + texts.status.length;
    return (
        <div className="ac-texts">
            {texts.actions.map((action) => (
                <section key={`a-${action.name}`}>
                    <h4>行动菜单的按钮 <code>{action.name}</code> <small className="muted">{action.main ? "主行动" : "自由行动"}</small></h4>
                    <Lines items={action.labels} long />
                </section>
            ))}
            {texts.decisions.map((decision) => (
                <section key={`d-${decision.key}`}>
                    <h4>决定面板 <code>{decision.key}</code></h4>
                    <p>标题：{decision.title !== "" ? decision.title : <span className="ac-bad">没写标题</span>}</p>
                    {decision.choices.length > 0 ? <Lines items={decision.choices} long /> : <p className="muted">这几局里没轮到过，没看到选项</p>}
                </section>
            ))}
            {texts.events.length > 0 && (
                <section>
                    <h4>日志里“玩家：……”的那一行</h4>
                    <Lines items={texts.events} />
                </section>
            )}
            {texts.status.length > 0 && (
                <section>
                    <h4>玩家卡片上的几行</h4>
                    <Lines items={texts.status} />
                </section>
            )}
            {texts.lines.length > 0 && (
                <section>
                    <h4>能力说明</h4>
                    <Lines items={texts.lines} />
                </section>
            )}
            {shown === 0 && <p className="muted">这几局里没出现过按钮、决定、日志上的字：这项能力只改数，或者电脑一次都没用到它。</p>}
            {texts.truncated && <p className="muted">句子太多，每一组只列了前面的（带数字的句子，每个数算一句）。</p>}
        </div>
    );
}

/** 一共几句（按钮上写“看文案（N 句）”） */
export const textsCount = (texts: AbilityTexts | undefined | null): number => (texts === undefined || texts === null ? 0 : countAbilityTexts(texts));
