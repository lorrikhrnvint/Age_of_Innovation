/**
 * 把一段字放进剪贴板。成了返回 true；浏览器不让（没有权限、不是 https）返回 false，由叫它的地方给别的办法（下载）。
 * 先用新的接口；不行再用老办法（放进一个看不见的框里、选中、复制）
 */
export async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // 往下用老办法
    }
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.position = "fixed";
    box.style.opacity = "0";
    document.body.append(box);
    box.select();
    let ok = false;
    try {
        ok = document.execCommand("copy");
    } catch {
        ok = false;
    }
    box.remove();
    return ok;
}
