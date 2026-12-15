#!/usr/bin/env bash
# 在你的 Mac 上运行，切到新服务器以后跑一次：让旧服务器退下来（旧服务器的配置读 server.env.old）。
#   ./tools/deploy/retire-old-server.sh
#
# 切换以后旧服务器上的游戏是停着的，但还剩两件事：旧网址还打得开网页（进去什么都做不了）；
# 旧服务器万一重启，pm2 会把旧游戏带着切换之前的旧存档又拉起来。这个脚本把它们收掉：
#   1. 旧网址整个跳到新网址：同一页，房间链接也带着（朋友以前发的链接还能用）
#   2. 把游戏服务器从 pm2 里去掉，旧服务器重启以后也不会自己起来
#   3. 去掉旧服务器的定时任务（每 10 分钟的备份、看门狗）
# 存档、代码、备份都不删。想让旧服务器恢复原样：AOI_ENV=server.env.old ./tools/deploy/deploy.sh
#
# 旧服务器的配置默认读 server.env.old，别的名字：OLD_ENV=那个文件名 ./tools/deploy/retire-old-server.sh
source "$(dirname "$0")/common.sh"

OLD_ENV="${OLD_ENV:-server.env.old}"
[ -f "$DEPLOY_DIR/$OLD_ENV" ] || { echo "找不到旧服务器的配置 tools/deploy/${OLD_ENV}"; exit 1; }
old() { AOI_ENV="$OLD_ENV" "$DEPLOY_DIR/ssh.sh" "$@"; }
# 旧服务器的网址和 IP（和别的脚本一样由 common.sh 算出来）
read -r OLD_DOMAIN OLD_IP <<< "$(AOI_ENV="$OLD_ENV" bash -c 'source "$1/common.sh"; echo "$DOMAIN $SERVER_IP"' _ "$DEPLOY_DIR")"

if [ -z "$OLD_DOMAIN" ] || [ "$OLD_DOMAIN" = "$DOMAIN" ]; then
    echo "旧服务器的网址（${OLD_DOMAIN:-空}）不对：它不能和新网址（${DOMAIN}）一样"
    exit 1
fi

step "先看新服务器（${SERVER_IP}）：是不是在用自己的游戏"
if ! remote "[ ! -s $AOI_ROOT/upstream ] && curl -fsS http://localhost:2567/hi >/dev/null"; then
    echo "新服务器还在转给旧服务器，或者游戏服务器没在跑。旧服务器先不动"
    exit 1
fi
echo "是"

echo
echo "要让旧服务器（${OLD_DOMAIN}）退下来：旧网址跳到 ${SITE_URL}，旧游戏不再启动，定时任务去掉。存档和代码不删。"
read -r -p "输入 yes 继续：" ok
[ "$ok" = "yes" ] || { echo "没动"; exit 1; }

step "旧服务器：旧网址跳到新网址，游戏服务器从 pm2 里去掉，去掉定时任务"
old "set -e
    printf '%s\n' \
        '# 旧网址整个跳到新网址（retire-old-server.sh 写的）。恢复原样：在 Mac 上 AOI_ENV=server.env.old ./tools/deploy/deploy.sh' \
        '${OLD_DOMAIN} {' \
        '	redir ${SITE_URL}{uri}' \
        '}' | sudo tee /etc/caddy/Caddyfile.new >/dev/null
    sudo caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null 2>&1 \
        || { sudo caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile; exit 1; }
    sudo mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile
    sudo systemctl reload caddy
    echo '旧网址现在跳到 ${SITE_URL}'

    pm2 delete aoi >/dev/null 2>&1 || true
    pm2 save --force >/dev/null
    echo '游戏服务器从 pm2 里去掉了'

    ( crontab -l 2>/dev/null | grep -v -e server-backup.sh -e server-watchdog.sh || true ) | crontab -
    echo '定时任务去掉了'"

step "检查：旧网址跳过去了吗"
# 直接连旧服务器的 IP（国内有时候解析不了 sslip.io）
loc=$(curl -sS -m 15 -o /dev/null -w '%{redirect_url}' --resolve "$OLD_DOMAIN:443:$OLD_IP" "https://$OLD_DOMAIN/" 2>/dev/null || true)
case "$loc" in
    "$SITE_URL"/*) echo "跳到 ${loc}" ;;
    *) echo "没看到跳转（看到的是：${loc:-空}）。在浏览器里打开 https://${OLD_DOMAIN} 看一眼：应该直接到新网址" ;;
esac

step "旧服务器退下来了"
echo "以后别再对旧服务器跑 deploy.sh（会把旧游戏又开起来）。GitHub 上的 SERVER_ENV_OLD 也要删掉，见《改动说明-新旧服务器过渡》"
