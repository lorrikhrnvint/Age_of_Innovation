#!/usr/bin/env bash
# 在你的 Mac 上运行：管理账户（M8-1）。改的是服务器上的存档。
#   ./tools/deploy/account.sh list                列出所有账户
#   ./tools/deploy/account.sh admin 邮箱          设成管理员（你自己注册好以后跑一次）
#   ./tools/deploy/account.sh unadmin 邮箱        取消管理员
#   ./tools/deploy/account.sh reset 邮箱          重置密码：打出一个临时密码，发给他；他登录以后必须先改密码
#   ./tools/deploy/account.sh disable 邮箱        停用：登不了，已经登着的马上退出。他的派系、对局都留着
#   ./tools/deploy/account.sh enable 邮箱         恢复
#
# 在服务器上用跑游戏服务器的那个用户（换成普通用户以后是 aoi）去改存档，存档文件的归属不会变。
# 游戏服务器不用停，正在玩的人不受影响。
source "$(dirname "$0")/common.sh"

usage() {
    sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
}

case "${1:-}" in
    list) ;;
    admin|unadmin|reset|disable|enable) [ -n "${2:-}" ] || usage ;;
    *) usage ;;
esac
# 邮箱原样放进服务器上的命令里，只许常见的字符
if [ -n "${2:-}" ] && ! [[ "$2" =~ ^[A-Za-z0-9._%+@-]+$ ]]; then
    echo "邮箱里有奇怪的字符：${2}"
    exit 1
fi

remote "set -e
    cd $AOI_ROOT/current/apps/backend
    as=''
    if [ -s $AOI_ROOT/service-user ]; then as=\"sudo runuser -u \$(cat $AOI_ROOT/service-user) --\"; fi
    \$as node --no-warnings=ExperimentalWarning --import tsx scripts/account.ts ${1} ${2:-}"
