#!/usr/bin/env bash
# 在你的 Mac 上运行：设 GitHub Actions 来网站取投稿用的那把钥匙（M7-6）。
#   ./tools/deploy/set-proposals-key.sh
# 在这台电脑上生成一把随机的钥匙，传到服务器上算成哈希存进存档（服务器上不留原文），再把钥匙在屏幕上显示一次。
# 把它贴进 GitHub 仓库：Settings → Secrets and variables → Actions → New repository secret，名字写 PROPOSALS_KEY。
# 想换就再跑一次：旧的那把马上不认了，记得把仓库里的 Secret 也换成新的。
# 游戏服务器不用停，正在玩的人不受影响。
source "$(dirname "$0")/common.sh"

key=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))')
if ! [[ "$key" =~ ^[A-Za-z0-9_-]{43}$ ]]; then
    echo "钥匙没生成出来（这台电脑上要有 Node）"
    exit 1
fi

# 钥匙从标准输入传过去，不放在命令行里（别人用 ps 看不到）
printf '%s\n' "$key" | remote "set -e
    cd $AOI_ROOT/current/apps/backend
    as=''
    if [ -s $AOI_ROOT/service-user ]; then as=\"sudo runuser -u \$(cat $AOI_ROOT/service-user) --\"; fi
    \$as node --no-warnings=ExperimentalWarning --import tsx scripts/proposal.ts set-key"

cat <<NEXT

这把钥匙只显示这一次：

    $key

贴进 GitHub 仓库：Settings → Secrets and variables → Actions → New repository secret
    Name    PROPOSALS_KEY
    Secret  上面那一行
NEXT
