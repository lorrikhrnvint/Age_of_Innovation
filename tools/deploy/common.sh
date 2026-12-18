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

# 连接复用（12-18）：第一次连服务器时建好一条连接，后面的 remote、ssh.sh 都从这一条走，不再每次重新握手。
# GitHub 的机器在海外、服务器在国内，每握一次手要一两秒，一次部署要连七八次。
# 脚本结束时关掉（下面的 close_ssh）；没关掉的（比如 ssh.sh 登录进去以后），闲 120 秒自己断。
# %C 是“用户、服务器、端口”算出来的一串字符：连不同的服务器（新旧两台）各用各的
[ -d "$HOME/.ssh" ] || install -d -m 700 "$HOME/.ssh"
SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30
    -o ControlMaster=auto -o "ControlPath=$HOME/.ssh/aoi-cm-%C" -o ControlPersist=120)

# 在服务器上执行一条命令：remote "pm2 list"
remote() {
    ssh "${SSH_OPTS[@]}" "$SSH_USER@$SERVER_IP" "$@"
}

# 关掉复用的那条连接（没有就算了）。脚本结束时自动调；自己设了 trap EXIT 的脚本，要在自己的 trap 里也调一下
close_ssh() {
    ssh "${SSH_OPTS[@]}" -O exit "$SSH_USER@$SERVER_IP" >/dev/null 2>&1 || true
}
trap close_ssh EXIT

# 打印一个步骤标题，顺便写上一步用了几秒（12-18：GitHub 上整个部署脚本只算一步，看不出是哪一段慢）
_step_name=""
_step_at=$SECONDS
step() {
    if [ -n "$_step_name" ]; then
        printf '    （%s：%d 秒）\n' "$_step_name" $((SECONDS - _step_at))
    fi
    _step_name="${1%% →*}"
    _step_at=$SECONDS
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
