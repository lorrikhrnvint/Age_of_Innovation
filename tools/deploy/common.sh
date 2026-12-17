# 部署脚本共用的部分（被其他脚本 source 进来，不用单独运行）
# 读 server.env，算出网址，提供 remote（在服务器上执行命令）等几个小函数。

set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$DEPLOY_DIR/../.." && pwd)"

# 平时读 server.env。换服务器的时候想对旧服务器做事，前面加 AOI_ENV=那个文件名，比如：
#   AOI_ENV=server.env.old ./tools/deploy/pull-backups.sh
ENV_NAME="${AOI_ENV:-server.env}"
if [ ! -f "$DEPLOY_DIR/$ENV_NAME" ]; then
    echo "找不到 tools/deploy/${ENV_NAME}"
    echo "先复制一份：cp tools/deploy/server.env.example tools/deploy/server.env，再把里面的 IP 改成你的服务器"
    exit 1
fi
# shellcheck source=/dev/null
source "$DEPLOY_DIR/$ENV_NAME"

: "${SERVER_IP:?server.env 里要写 SERVER_IP}"
SSH_USER="${SSH_USER:-ubuntu}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/oracle_aoi}"
SSH_KEY="${SSH_KEY/#\~/$HOME}"            # 把开头的 ~ 换成家目录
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

# 部署前先备份一次存档：服务器上留一份，再传到 OSS（server.env 里写了 OSS_BUCKET 才做）。
# 用的是 Mac 上这份 server-backup.sh（传上去跑），不是服务器上旧版本里的那份。
# OSS 没传成整个脚本停下来，不往下部署；服务器上还没有存档（第一次部署）就跳过
backup_before_deploy() {
    if [ -z "${OSS_BUCKET:-}" ]; then
        echo "server.env 里没写 OSS_BUCKET，部署前不备份"
        return 0
    fi
    if ! remote "bash -s -- --require-oss" < "$DEPLOY_DIR/server-backup.sh"; then
        echo "备份没成功，先不部署"
        exit 1
    fi
}

# 用 Caddyfile.template 生成大创这个网站的配置，装到服务器的 /etc/caddy/sites/aoi.caddy，
# 先检查写得对不对，再让 Caddy 重新加载（不会断开正在玩的人）。
# 同一台服务器上还有方舟（ark-nova.ayuana.top），总的 /etc/caddy/Caddyfile 只有一行 import，
# 每个网站一个文件，各写各的，不会互相覆盖。真正干活的是 caddy-install.sh（传到服务器上用 root 跑）。
# 第一次跑的时候，原来那份总的 Caddyfile 留在服务器的 /etc/caddy/Caddyfile.before-sites
render_caddy() {
    local site
    site=$(sed -e "s|__DOMAIN__|$DOMAIN|g" "$DEPLOY_DIR/Caddyfile.template" | base64 | tr -d '\n')
    remote "sudo env SITE_NAME=aoi SITE_B64=$site bash -s" < "$DEPLOY_DIR/caddy-install.sh"
}
