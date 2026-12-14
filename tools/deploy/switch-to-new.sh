#!/usr/bin/env bash
# 在你的 Mac 上运行：过渡期结束，从“转给旧服务器”切到新服务器自己的游戏。趁旧服务器还在的时候跑，一步都不丢。
#   ./tools/deploy/switch-to-new.sh
#
# 做这几件事：
#   1. 停掉旧服务器上的游戏（正在玩的人会断开，自动重连，等几十秒）
#   2. 从旧服务器拿最新的存档，下载到 Mac 的 backups/
#   3. 换到新服务器上（换之前新服务器上那份也会先备份）
#   4. 新服务器的 Caddy 改成用自己的游戏；记下“已经切过来了”
#   5. 把 server.env 里 UPSTREAM_HOST、UPSTREAM_IP 两行注释掉
# 网址不变，大家的登录状态、对局都在存档里一起搬过来，刷新一下或者等自动重连就接着玩。
#
# 旧服务器的配置默认读 server.env.old，别的名字：OLD_ENV=那个文件名 ./tools/deploy/switch-to-new.sh
source "$(dirname "$0")/common.sh"

OLD_ENV="${OLD_ENV:-server.env.old}"
old() { AOI_ENV="$OLD_ENV" "$DEPLOY_DIR/ssh.sh" "$@"; }

if [ -z "${UPSTREAM_HOST:-}" ]; then
    echo "server.env 里没有 UPSTREAM_HOST：现在本来就是用新服务器自己的游戏，不用切"
    exit 1
fi
[ -f "$DEPLOY_DIR/$OLD_ENV" ] || { echo "找不到旧服务器的配置 tools/deploy/${OLD_ENV}"; exit 1; }

echo "要把 $SITE_URL 从旧服务器（${UPSTREAM_HOST}）切到新服务器（${SERVER_IP}）。"
echo "旧服务器上的游戏会停掉，正在玩的人会断开几十秒，然后自动连到新服务器。"
read -r -p "输入 yes 继续：" ok
[ "$ok" = "yes" ] || { echo "没动"; exit 1; }

step "1/5 停掉旧服务器上的游戏"
old "pm2 stop aoi >/dev/null && echo 停了"

step "2/5 从旧服务器拿最新的存档到 Mac"
mkdir -p "$REPO_DIR/backups"
out="$REPO_DIR/backups/aoi-$(date +%Y%m%d-%H%M%S).sqlite"
if ! old "set -e
        tmp=\$(mktemp /tmp/aoi-final.XXXXXX)
        trap 'rm -f \$tmp' EXIT
        sqlite3 $AOI_ROOT/data/aoi.sqlite \".backup '\$tmp'\"
        cat \$tmp" > "$out.part" || [ "$(head -c 15 "$out.part")" != "SQLite format 3" ]; then
    rm -f "$out.part"
    echo "没拿到旧服务器的存档。旧服务器的游戏已经停了，先开回来："
    echo "    AOI_ENV=$OLD_ENV ./tools/deploy/ssh.sh pm2 start aoi"
    exit 1
fi
mv "$out.part" "$out"
echo "拿到了：backups/$(basename "$out")（$(du -h "$out" | cut -f1 | tr -d ' ')）"

step "3/5 换到新服务器上"
if ! "$DEPLOY_DIR/restore.sh" "$out" --yes; then
    echo "换存档没成功。新服务器还在转给旧服务器，先把旧服务器的游戏开回来："
    echo "    AOI_ENV=$OLD_ENV ./tools/deploy/ssh.sh pm2 start aoi"
    exit 1
fi

step "4/5 新服务器改成用自己的游戏"
remote "set -e
    date '+%F %T' > $AOI_ROOT/switched
    rm -f $AOI_ROOT/upstream $AOI_ROOT/watchdog-fails
    sudo bash $AOI_ROOT/current/tools/deploy/server-caddy.sh
    for i in \$(seq 1 30); do curl -fsS http://localhost:2567/hi >/dev/null 2>&1 && { echo 游戏服务器在跑; exit 0; }; sleep 1; done
    echo '30 秒还没起来，看看日志：'; pm2 logs aoi --lines 40 --nostream; exit 1"

step "5/5 server.env 里的 UPSTREAM_HOST、UPSTREAM_IP 注释掉（以后部署不会再转回旧服务器）"
sed -i.bak -e 's/^UPSTREAM_HOST=/# 切到新服务器以后不用了：UPSTREAM_HOST=/' -e 's/^UPSTREAM_IP=/# 切到新服务器以后不用了：UPSTREAM_IP=/' "$DEPLOY_DIR/server.env"
rm -f "$DEPLOY_DIR/server.env.bak"
grep -n "UPSTREAM" "$DEPLOY_DIR/server.env" || true

step "切好了：$SITE_URL 现在用的是新服务器"
echo "旧服务器上的游戏停着没删。用几天没问题再释放试用机（见《改动说明-搬到新服务器和域名》第 7 步）"
