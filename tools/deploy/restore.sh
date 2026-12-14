#!/usr/bin/env bash
# 在你的 Mac 上运行：用一个备份替换服务器上的存档。换服务器（搬家）、或者存档坏了的时候用。
#   ./tools/deploy/restore.sh backups/aoi-20261201-040000.sqlite     用 Mac 上的一份
#   ./tools/deploy/restore.sh oss:aoi-20261201-040000.sqlite         用 OSS 上的一份（服务器直接从 OSS 拿）
#   ./tools/deploy/restore.sh oss:old-backups/aoi-20261201-040000.sqlite   用 OSS 上旧服务器传的一份
#   最后加 --yes：不问，直接换（switch-to-new.sh 用）
# 看 OSS 上有哪些：./tools/deploy/pull-backups.sh --list
# 要先 deploy.sh 部署过一次。替换前会先把服务器现在的存档备份一份。
source "$(dirname "$0")/common.sh"

src="${1:-}"
assume_yes=no
[ "${2:-}" = "--yes" ] && assume_yes=yes
UPLOAD="$AOI_ROOT/data/aoi.sqlite.upload"

case "$src" in
    oss:*)
        name="${src#oss:}"
        [[ "$name" == */* ]] || name="${OSS_PREFIX:-backups}/$name"     # 没写文件夹就用 server.env 里这台服务器的
        [[ "$name" =~ ^(backups|old-backups)/aoi-[0-9]{8}-[0-9]{6}\.sqlite$ ]] || { echo "文件名不对：${name}（应该像 aoi-20261215-040000.sqlite 或 old-backups/aoi-20261215-040000.sqlite）"; exit 1; }
        [ -n "${OSS_BUCKET:-}" ] || { echo "server.env 里没写 OSS_BUCKET，用不了 oss:"; exit 1; }
        step "服务器从 OSS 拿 $name"
        remote "ossutil -c $AOI_ROOT/ossutil.conf cp oss://$OSS_BUCKET/$name $UPLOAD -f >/dev/null"
        ;;
    "")
        echo "用法："
        echo "  ./tools/deploy/restore.sh backups/aoi-某个时间.sqlite"
        echo "  ./tools/deploy/restore.sh oss:aoi-某个时间.sqlite"
        exit 1
        ;;
    *)
        [ -f "$src" ] || { echo "找不到 ${src}"; exit 1; }
        step "把 $src 传到服务器"
        remote "cat > $UPLOAD" < "$src"
        ;;
esac

# 在服务器上看一眼：是不是游戏的存档、里面有多少
counts=$(remote "sqlite3 $UPLOAD 'SELECT (SELECT count(*) FROM games), (SELECT count(*) FROM moves)' 2>/dev/null" || true)
if ! [[ "$counts" =~ ^[0-9]+\|[0-9]+$ ]]; then
    remote "rm -f $UPLOAD"
    echo "$src 看起来不是游戏的存档（读不出 games 表），没动"
    exit 1
fi
echo "要用 $src 替换服务器 $SERVER_IP 上的存档。里面有 ${counts%%|*} 局、${counts##*|} 步。"
ok=yes
[ "$assume_yes" = yes ] || read -r -p "正在进行的对局会断开一下。输入 yes 继续：" ok
if [ "$ok" != "yes" ]; then
    remote "rm -f $UPLOAD"
    echo "没动"
    exit 1
fi

step "先备份服务器现在的存档"
remote "bash -s" < "$DEPLOY_DIR/server-backup.sh"

step "停游戏服务器，换存档，再启动"
remote "set -e
    pm2 stop aoi >/dev/null
    cd $AOI_ROOT/data
    rm -f aoi.sqlite-journal aoi.sqlite-wal aoi.sqlite-shm
    mv aoi.sqlite.upload aoi.sqlite
    # 游戏服务器换成普通用户跑以后（run-as-service-user.sh），新存档要交给那个用户，不然它写不了
    if [ -s $AOI_ROOT/service-user ]; then chown \"\$(cat $AOI_ROOT/service-user):\" aoi.sqlite; fi
    pm2 start aoi >/dev/null
    echo 换好了，服务器上现在有 \$(sqlite3 aoi.sqlite 'SELECT count(*) FROM games') 局"
