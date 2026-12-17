#!/usr/bin/env bash
# 在服务器上跑（不用手动跑：common.sh 的 render_caddy 把它传上去，用 root 执行）。
# 把一个网站的配置装进 /etc/caddy/sites/<名字>.caddy，再让 Caddy 重新加载（不会断开正在玩的人）。
#
# 为什么这样：同一台服务器上有大创（aoi）和方舟（ark）两个网站。以前大创每次部署都把整个
# /etc/caddy/Caddyfile 重写一遍，方舟也这么做的话两边会互相覆盖。现在总的 Caddyfile 只有一行
#   import /etc/caddy/sites/*.caddy
# 每个网站一个文件，各写各的。
#
# 要的环境变量：
#   SITE_NAME   网站的名字：aoi / ark（文件名就是 sites/<名字>.caddy）
#   SITE_B64    这个网站的配置（Caddyfile.template 填好网址以后），base64
# 测试用（平时不用写）：CADDY_DIR 换配置目录（默认 /etc/caddy），CADDY_RELOAD 换重新加载的命令
set -euo pipefail
: "${SITE_NAME:?要写 SITE_NAME}"
: "${SITE_B64:?要写 SITE_B64}"
case "$SITE_NAME" in *[!a-z0-9-]*) echo "网站名字只能是小写字母、数字、-：$SITE_NAME"; exit 1 ;; esac

DIR="${CADDY_DIR:-/etc/caddy}"
RELOAD="${CADDY_RELOAD:-systemctl reload caddy}"
MAIN_LINE="import $DIR/sites/*.caddy"

mkdir -p "$DIR/sites"
check=$(mktemp -d)
trap 'rm -rf "$check"' EXIT

# 1. 先拼一份"换了以后"的完整配置检查：别的网站照旧，这个网站换成新的。有错就停，服务器上什么都不动
mkdir "$check/sites"
cp "$DIR"/sites/*.caddy "$check/sites/" 2>/dev/null || true
printf '%s' "$SITE_B64" | base64 -d > "$check/sites/$SITE_NAME.caddy"
echo "import $check/sites/*.caddy" > "$check/Caddyfile"
if ! caddy validate --config "$check/Caddyfile" --adapter caddyfile >/dev/null 2>&1; then
    caddy validate --config "$check/Caddyfile" --adapter caddyfile || true
    echo "Caddy 配置有错，没换（服务器上的配置还是原来的）"
    exit 1
fi

# 2. 换进去。换之前的两个文件留在 check 里，重新加载失败时换回去
changed=0
mkdir "$check/before"
[ -f "$DIR/Caddyfile" ] && cp "$DIR/Caddyfile" "$check/before/Caddyfile"
[ -f "$DIR/sites/$SITE_NAME.caddy" ] && cp "$DIR/sites/$SITE_NAME.caddy" "$check/before/site"
if ! cmp -s "$check/sites/$SITE_NAME.caddy" "$DIR/sites/$SITE_NAME.caddy"; then
    cp "$check/sites/$SITE_NAME.caddy" "$DIR/sites/$SITE_NAME.caddy"
    chmod 644 "$DIR/sites/$SITE_NAME.caddy"
    changed=1
fi
if [ "$(cat "$DIR/Caddyfile" 2>/dev/null)" != "$MAIN_LINE" ]; then
    # 第一次换成每个网站一个文件：原来那份总的 Caddyfile 留着，不覆盖以前留的
    if [ -f "$DIR/Caddyfile" ] && [ ! -f "$DIR/Caddyfile.before-sites" ]; then
        cp "$DIR/Caddyfile" "$DIR/Caddyfile.before-sites"
        echo "原来的 Caddyfile 留了一份：$DIR/Caddyfile.before-sites"
    fi
    echo "$MAIN_LINE" > "$DIR/Caddyfile"
    chmod 644 "$DIR/Caddyfile"
    changed=1
fi

if [ "$changed" = 0 ]; then
    echo "Caddy 配置没变（$SITE_NAME）"
    exit 0
fi
if $RELOAD; then
    echo "Caddy 配置已更新（$SITE_NAME）"
else
    echo "Caddy 重新加载失败，换回原来的配置"
    if [ -f "$check/before/Caddyfile" ]; then cp "$check/before/Caddyfile" "$DIR/Caddyfile"; fi
    if [ -f "$check/before/site" ]; then cp "$check/before/site" "$DIR/sites/$SITE_NAME.caddy"; else rm -f "$DIR/sites/$SITE_NAME.caddy"; fi
    $RELOAD || true
    exit 1
fi
