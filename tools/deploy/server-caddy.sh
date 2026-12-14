#!/usr/bin/env bash
# 在服务器上运行（用 root）：生成 Caddy 的配置 /etc/caddy/Caddyfile 并让 Caddy 重新加载（不会断开正在玩的人）。
#   - /srv/aoi/upstream 里有内容（“旧服务器网址 旧服务器IP”）：转给旧服务器（Caddyfile.proxy.template）
#   - 没有：自己提供网页和游戏（Caddyfile.template）
# 网址在 /srv/aoi/domain 里。模板用正在用的那个版本里的（/srv/aoi/current/tools/deploy/）。
# deploy.sh 每次部署会跑；server-watchdog.sh、switch-to-new.sh 切到新服务器时也会跑。
set -euo pipefail

AOI_ROOT=/srv/aoi
TPL_DIR=$AOI_ROOT/current/tools/deploy
DOMAIN=$(cat "$AOI_ROOT/domain")

if [ -s "$AOI_ROOT/upstream" ]; then
    read -r up_host up_ip < "$AOI_ROOT/upstream"
    sed -e "s|__DOMAIN__|$DOMAIN|g" -e "s|__UPSTREAM_HOST__|$up_host|g" -e "s|__UPSTREAM_IP__|$up_ip|g" \
        "$TPL_DIR/Caddyfile.proxy.template" > /etc/caddy/Caddyfile.new
    mode="转给旧服务器 $up_host"
else
    sed -e "s|__DOMAIN__|$DOMAIN|g" "$TPL_DIR/Caddyfile.template" > /etc/caddy/Caddyfile.new
    mode="用这台服务器自己的游戏"
fi

if ! caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null 2>&1; then
    caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile || true
    rm -f /etc/caddy/Caddyfile.new
    exit 1
fi
if cmp -s /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile; then
    rm /etc/caddy/Caddyfile.new
    echo "Caddy 配置没变（$mode）"
else
    mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile
    systemctl reload caddy
    echo "Caddy 配置已更新：$mode"
fi
