#!/usr/bin/env bash
# 在你的 Mac 上运行：把存档备份下载到仓库的 backups/ 文件夹（backups/ 不提交到 git）。
#
# 配了 OSS（server.env 里有 OSS_BUCKET）：备份在 OSS 上，要用的时候才下载一份
#   ./tools/deploy/pull-backups.sh                 列出 OSS 上的备份，下载最新的那份
#   ./tools/deploy/pull-backups.sh aoi-某个时间.sqlite   下载指定的那份
#   ./tools/deploy/pull-backups.sh --list          只列出来，不下载
#   ./tools/deploy/pull-backups.sh --now           先让服务器马上备份一次（也传到 OSS），再下载这份
#
# 没配 OSS（比如旧服务器：AOI_ENV=server.env.old ./tools/deploy/pull-backups.sh）：
#   先让服务器备份一次，再把服务器上所有备份都下载下来
source "$(dirname "$0")/common.sh"
mkdir -p "$REPO_DIR/backups"

if [ -z "${OSS_BUCKET:-}" ]; then
    step "服务器上备份一次"
    remote "bash $AOI_ROOT/current/tools/deploy/server-backup.sh"
    step "下载到 backups/"
    remote "cd $AOI_ROOT/backups && tar -c aoi-*.sqlite" | tar -x -C "$REPO_DIR/backups"
    ls -lt "$REPO_DIR/backups" | head -6
    echo "（一共 $(ls "$REPO_DIR"/backups/aoi-*.sqlite | wc -l | tr -d ' ') 份）"
    exit 0
fi

OSS="ossutil -c $AOI_ROOT/ossutil.conf"
PREFIX="oss://$OSS_BUCKET/backups"

case "${1:-}" in
    --now)
        step "服务器上马上备份一次"
        remote "bash -s -- --require-oss" < "$DEPLOY_DIR/server-backup.sh"
        want="" ;;
    --list|"") want="" ;;
    aoi-*.sqlite)
        [[ "$1" =~ ^aoi-[0-9]{8}-[0-9]{6}\.sqlite$ ]] || { echo "文件名不对：${1}（应该像 aoi-20261215-040000.sqlite）"; exit 1; }
        want="$1" ;;
    *) sed -n '4,8p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

step "OSS 上的备份（oss://$OSS_BUCKET/backups/）"
names=$(remote "$OSS ls $PREFIX/ -s" | grep -o 'aoi-[0-9]\{8\}-[0-9]\{6\}\.sqlite' | sort -r || true)
if [ -z "$names" ]; then
    echo "OSS 上还没有备份"
    exit 1
fi
printf '%s\n' "$names" | sed 's/^/  /'
[ "${1:-}" = "--list" ] && exit 0

if [ -z "$want" ]; then
    want=$(printf '%s\n' "$names" | head -1)
elif ! printf '%s\n' "$names" | grep -qx "$want"; then
    echo "OSS 上没有 ${want}"
    exit 1
fi

out="$REPO_DIR/backups/$want"
if [ -f "$out" ]; then
    echo "backups/$want 已经下载过了"
    exit 0
fi

step "下载 $want → backups/"
part="$out.part"     # 先下载到 .part，检查没问题再改成正式的名字
# 服务器从 OSS 内网拿到临时文件再传过来：Mac 上不用装 ossutil，也不用放密钥
if ! remote "set -e
        tmp=\$(mktemp /tmp/aoi-pull.XXXXXX)
        trap 'rm -f \$tmp' EXIT
        $OSS cp $PREFIX/$want \$tmp -f >/dev/null
        cat \$tmp" > "$part"; then
    rm -f "$part"
    echo "下载没成功"
    exit 1
fi
if [ "$(head -c 15 "$part")" != "SQLite format 3" ]; then
    echo "下载下来的不是 SQLite 存档：${part}，打开看看服务器回了什么"
    exit 1
fi
mv "$part" "$out"
echo "下载好了：backups/$want（$(du -h "$out" | cut -f1 | tr -d ' ')）"
