# 部署脚本共用的部分（被其他脚本 source 进来，不用单独运行）
# 读 server.env，算出网址，提供 remote（在服务器上执行命令）等几个小函数。

set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$DEPLOY_DIR/../.." && pwd)"

if [ ! -f "$DEPLOY_DIR/server.env" ]; then
    echo "找不到 tools/deploy/server.env"
    echo "先复制一份：cp tools/deploy/server.env.example tools/deploy/server.env，再把里面的 IP 改成你的服务器"
    exit 1
fi
# shellcheck source=/dev/null
source "$DEPLOY_DIR/server.env"

: "${SERVER_IP:?server.env 里要写 SERVER_IP}"
SSH_USER="${SSH_USER:-ubuntu}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/oracle_aoi}"
SSH_KEY="${SSH_KEY/#\~/$HOME}"            # 把开头的 ~ 换成家目录
WEB_USER="${WEB_USER:-aoi}"
# 管理页（历史对局、回放）的密钥，用 set-admin-key.sh 生成。
# 还没生成时随手编一串谁也不知道的填进 Caddy 配置，等于谁都打不开（每次部署都换，反正没人用得上）
ADMIN_KEY="${ADMIN_KEY:-locked-$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')}"
DOMAIN="${DOMAIN:-${SERVER_IP//./-}.sslip.io}"
case "$DOMAIN" in
    *://*) SITE_URL="$DOMAIN" ;;           # 本地测试时会写成 http://localhost:8080
    *)     SITE_URL="https://$DOMAIN" ;;
esac

# 服务器上的目录（server-setup.sh 建好的）
AOI_ROOT=/srv/aoi

SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30)

# 在服务器上执行一条命令：remote "pm2 list"
remote() {
    ssh "${SSH_OPTS[@]}" "$SSH_USER@$SERVER_IP" "$@"
}

# 打印一个步骤标题
step() {
    printf '\n\033[1;34m==> %s\033[0m\n' "$*"
}

# 把服务器上现在的存档直接备份到这台 Mac 的 backups/，服务器上不留备份文件。
# 服务器上先用 sqlite3 的 .backup 拷到一个临时文件（游戏服务器正在写存档的时候拷也不会坏），传回来以后马上删掉。
# 服务器上还没有存档（第一次部署）就跳过；备份没成功整个脚本停下来，不往下部署
backup_to_mac() {
    local out part
    mkdir -p "$REPO_DIR/backups"
    out="$REPO_DIR/backups/aoi-$(date +%Y%m%d-%H%M%S).sqlite"
    part="$out.part"       # 先下载到 .part，检查没问题再改成正式的名字，半截的文件不会混进备份里
    if ! remote "set -e
            DB=$AOI_ROOT/data/aoi.sqlite
            [ -f \$DB ] || exit 0
            tmp=\$(mktemp /tmp/aoi-backup.XXXXXX)
            trap 'rm -f \$tmp' EXIT
            sqlite3 \$DB \".backup '\$tmp'\"
            cat \$tmp" > "$part"; then
        rm -f "$part"
        echo "备份没成功，先不部署。看看能不能连上服务器：./tools/deploy/ssh.sh"
        exit 1
    fi
    if [ ! -s "$part" ]; then
        rm -f "$part"
        echo "服务器上还没有存档，不用备份"
        return 0
    fi
    if [ "$(head -c 15 "$part")" != "SQLite format 3" ]; then
        echo "下载下来的不是 SQLite 存档：${part}。先不部署，打开这个文件看看服务器回了什么"
        exit 1
    fi
    mv "$part" "$out"
    echo "备份好了：${out#"$REPO_DIR"/}（$(du -h "$out" | cut -f1 | tr -d ' ')）"
}

# 用 Caddyfile.template + 服务器上存的密码哈希，生成服务器的 /etc/caddy/Caddyfile，
# 先检查写得对不对，再让 Caddy 重新加载（不会断开正在玩的人）
render_caddy() {
    remote "set -e
        if ! sudo test -s /etc/caddy/aoi-password.hash; then
            echo '服务器上还没有设网页密码，先跑 tools/deploy/set-password.sh'; exit 1
        fi
        HASH=\$(sudo cat /etc/caddy/aoi-password.hash)
        sed -e 's|__DOMAIN__|$DOMAIN|g' -e 's|__USER__|$WEB_USER|g' -e 's|__ADMIN_KEY__|$ADMIN_KEY|g' -e \"s|__HASH__|\$HASH|g\" \
            | sudo tee /etc/caddy/Caddyfile.new >/dev/null
        sudo caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null 2>&1 \
            || { sudo caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile; exit 1; }
        if sudo cmp -s /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile; then
            sudo rm /etc/caddy/Caddyfile.new
        else
            sudo mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile
            sudo systemctl reload caddy
            echo 'Caddy 配置已更新'
        fi" < "$DEPLOY_DIR/Caddyfile.template"
}

# 问两遍密码，在服务器上算成哈希存起来（服务器上不留明文），再生成 Caddyfile
set_password() {
    local pw1 pw2
    read -r -s -p "网页密码（要发给朋友的那个）：" pw1; echo
    read -r -s -p "再输一遍：" pw2; echo
    if [ -z "$pw1" ]; then echo "密码不能是空的"; exit 1; fi
    if [ "$pw1" != "$pw2" ]; then echo "两遍不一样，再来一次"; exit 1; fi
    printf '%s\n' "$pw1" | remote "set -e
        HASH=\$(caddy hash-password)
        echo \"\$HASH\" | sudo tee /etc/caddy/aoi-password.hash >/dev/null
        sudo chmod 600 /etc/caddy/aoi-password.hash"
    render_caddy
    echo "密码设好了。浏览器弹窗里：用户名 ${WEB_USER}，密码就是你刚才输的"
}
