#!/usr/bin/env bash
# 在你的 Mac 上运行，只要跑一次：让游戏服务器从 root 换成一个普通用户（aoi）来跑。
#   ./tools/deploy/run-as-service-user.sh           换过去
#   ./tools/deploy/run-as-service-user.sh --undo    换回 root（出了问题时用）
#
# 为什么要换：游戏服务器直接处理玩家发来的东西，万一被人钻了漏洞，
# 用 root 跑丢的是整台机器，用普通用户跑只碰得到游戏自己的存档。
# 详细的见 docs/改动说明-游戏服务器换成普通用户跑.md
#
# 先后顺序：先把这次的改动提交、deploy.sh 部署一次，再跑这个脚本。
# 换的时候游戏服务器要重新启动一次，正在玩的人会断几秒，自动连回来。
# 检查没通过会自动换回 root。
source "$(dirname "$0")/common.sh"

# 注意：变量后面紧跟着中文（没有空格）时要写成 ${名字}。
# Mac 上的 bash 会把中文字符的第一个字节也当成变量名的一部分，然后报“unbound variable”

case "${1:-}" in
    "")      action=switch ;;
    --undo)  action=undo ;;
    *)       echo "用法：./tools/deploy/run-as-service-user.sh [--undo]"; exit 1 ;;
esac

if [ "$SSH_USER" != "root" ]; then
    echo "这个脚本是给“用 root 登录服务器”的情况用的。"
    echo "你现在登录用的是 ${SSH_USER}，pm2 和游戏服务器本来就是 $SSH_USER 在跑，这个脚本管不了，什么都没动"
    exit 1
fi

if [ "$action" = switch ]; then
    step "让游戏服务器换成普通用户跑（${SERVER_IP}）"
else
    step "让游戏服务器换回 root 跑（${SERVER_IP}）"
fi
remote "bash -s -- $action" < "$DEPLOY_DIR/server-run-as.sh"
