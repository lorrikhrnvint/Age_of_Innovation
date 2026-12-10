#!/usr/bin/env bash
# 在你的 Mac 上运行：用一个备份文件替换服务器上的存档。换服务器（搬家）的时候用。
#   ./tools/deploy/restore.sh backups/aoi-20261201-040000.sqlite
# 要先 deploy.sh 部署过一次。替换前会先把服务器现在的存档备份一份。
source "$(dirname "$0")/common.sh"

file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
    echo "用法：./tools/deploy/restore.sh backups/aoi-某个时间.sqlite"
    exit 1
fi
if ! sqlite3 "$file" "SELECT count(*) FROM games" >/dev/null 2>&1; then
    echo "$file 看起来不是游戏的存档（读不出 games 表）"
    exit 1
fi
echo "要用 $file 替换服务器 $SERVER_IP 上的存档。"
echo "里面有 $(sqlite3 "$file" "SELECT count(*) FROM games") 局、$(sqlite3 "$file" "SELECT count(*) FROM moves") 步。"
read -r -p "正在进行的对局会断开一下。输入 yes 继续：" ok
[ "$ok" = "yes" ] || { echo "没动"; exit 1; }

step "先备份服务器现在的存档"
remote "bash $AOI_ROOT/current/tools/deploy/server-backup.sh"

step "停游戏服务器，换存档，再启动"
remote "cat > $AOI_ROOT/data/aoi.sqlite.upload" < "$file"
remote "set -e
    pm2 stop aoi >/dev/null
    cd $AOI_ROOT/data
    rm -f aoi.sqlite-journal aoi.sqlite-wal aoi.sqlite-shm
    mv aoi.sqlite.upload aoi.sqlite
    # 游戏服务器换成普通用户跑以后（run-as-service-user.sh），新存档要交给那个用户，不然它写不了
    if [ -s $AOI_ROOT/service-user ]; then chown \"\$(cat $AOI_ROOT/service-user):\" aoi.sqlite; fi
    pm2 start aoi >/dev/null
    echo 换好了，服务器上现在有 \$(sqlite3 aoi.sqlite 'SELECT count(*) FROM games') 局"
