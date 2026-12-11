#!/usr/bin/env bash
# 在你的 Mac 上运行：设注册用的邀请码（M8-3 第 2 步起，注册账户要填它）。
#   ./tools/deploy/set-invite-code.sh
# 问你两遍，传到服务器上算成哈希存进存档（服务器上不留原文）。
# 想换就再跑一次：以后注册的人要填新的，已经注册的人不受影响。
# 游戏服务器不用停，正在玩的人不受影响。
source "$(dirname "$0")/common.sh"

read -r -s -p "邀请码（发给朋友的那个）：" code1; echo
read -r -s -p "再输一遍：" code2; echo
if [ -z "$code1" ]; then echo "邀请码不能是空的"; exit 1; fi
if [ "$code1" != "$code2" ]; then echo "两遍不一样，再来一次"; exit 1; fi

# 邀请码从标准输入传过去，不放在命令行里（别人用 ps 看不到）
printf '%s\n' "$code1" | remote "set -e
    cd $AOI_ROOT/current/apps/backend
    as=''
    if [ -s $AOI_ROOT/service-user ]; then as=\"sudo runuser -u \$(cat $AOI_ROOT/service-user) --\"; fi
    \$as node --no-warnings=ExperimentalWarning --import tsx scripts/account.ts set-invite"
