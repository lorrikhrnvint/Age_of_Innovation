#!/usr/bin/env bash
# 在你的 Mac 上运行，只要跑一次：把一台新开的服务器准备好。
#   ./tools/deploy/setup-server.sh
# 之后上传游戏用 deploy.sh。
source "$(dirname "$0")/common.sh"

step "连接服务器 $SSH_USER@$SERVER_IP"
remote "echo 连上了：\$(hostname)，\$(lsb_release -ds 2>/dev/null || uname -sr)"

step "把准备脚本传上去，用 sudo 运行（要几分钟）"
remote "cat > /tmp/aoi-server-setup.sh" < "$DEPLOY_DIR/server-setup.sh"
remote "sudo NPM_REGISTRY='${NPM_REGISTRY:-}' OSS_BUCKET='${OSS_BUCKET:-}' OSS_REGION='${OSS_REGION:-}' \
    OSS_PREFIX='${OSS_PREFIX:-backups}' OSS_PUBLIC='${OSS_PUBLIC:-}' BACKUP_CRON='${BACKUP_CRON:-0 4 */3 * *}' \
    bash /tmp/aoi-server-setup.sh $SSH_USER"

step "全部好了。下一步：./tools/deploy/deploy.sh 把游戏传上去，再用 ./tools/deploy/set-invite-code.sh 设注册的邀请码"
