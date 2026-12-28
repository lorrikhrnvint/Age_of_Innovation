#!/usr/bin/env bash
# 在服务器上运行：把存档备份一份。
#   1. 先存到服务器上的 /srv/aoi/backups/，这里只留最近 3 份（要恢复时最快）
#   2. 再传到阿里云 OSS（setup-server.sh 配好了才传），OSS 上只留最近 10 份。
#      放在 OSS 的哪个文件夹看 /srv/aoi/oss-prefix：新服务器是 backups，旧服务器是 old-backups
#   配了 OSS 时，存档从上次传完以后一点没变，就什么都不做（旧服务器每 10 分钟跑一次，没人玩的时候不白传）
#
# 谁会跑它：
#   - 定时任务：每 3 天凌晨 4 点（server-setup.sh 设的）
#   - deploy.sh 部署前：从 Mac 把这个脚本传上来跑，带 --require-oss（OSS 没传成就不部署）
#   - restore.sh 换存档之前
#
#   bash server-backup.sh                 平时：OSS 没配好也照样在本地备份
#   bash server-backup.sh --require-oss   OSS 没配好或者没传成就报错退出
set -euo pipefail

AOI_ROOT=/srv/aoi
DB=$AOI_ROOT/data/aoi.sqlite
DIR=$AOI_ROOT/backups
KEEP_LOCAL=3
KEEP_OSS=10
OSS_CONF=$AOI_ROOT/ossutil.conf     # ossutil 的配置（用服务器绑的 RAM 角色登录，不放密钥）
OSS_BUCKET_FILE=$AOI_ROOT/oss-bucket
OSS_PREFIX=$(cat "$AOI_ROOT/oss-prefix" 2>/dev/null || echo backups)
LAST_MARK=$AOI_ROOT/backups/.last-oss-upload     # 上次传到 OSS 时存档文件的修改时间和大小
REQUIRE_OSS=no
[ "${1:-}" = "--require-oss" ] && REQUIRE_OSS=yes

log() { echo "$(date '+%F %T') $*"; }

if [ ! -f "$DB" ]; then
    log "还没有存档，不用备份"
    exit 0
fi

oss_ready=no
if [ -s "$OSS_CONF" ] && [ -s "$OSS_BUCKET_FILE" ] && command -v ossutil >/dev/null; then oss_ready=yes; fi

# 存档的“样子”：修改时间 + 大小。和上次传 OSS 时一样，说明这之间没人动过存档
stamp=$(stat -c '%Y %s' "$DB")
if [ "$oss_ready" = yes ] && [ "$stamp" = "$(cat "$LAST_MARK" 2>/dev/null || true)" ]; then
    log "存档从上次传到 OSS 以后没变，不用再备份"
    exit 0
fi

mkdir -p "$DIR"
name="aoi-$(date +%Y%m%d-%H%M%S).sqlite"
out="$DIR/$name"
# 用 sqlite3 自己的 .backup：游戏服务器正在写存档的时候复制也不会坏
# 默认 busy_timeout 是 0，撞上服务器正在写的那一毫秒会立刻报 database is locked；设 15 秒等待并最多重试 3 次
backup_ok=no
for attempt in 1 2 3; do
    if sqlite3 -cmd ".timeout 15000" "$DB" ".backup '$out'"; then
        backup_ok=yes
        break
    fi
    rm -f "$out"
    log "第 $attempt 次备份遇到数据库锁，等待后重试…"
    sleep 2
done
if [ "$backup_ok" != yes ]; then
    log "备份失败：数据库持续被占用"
    exit 1
fi
log "备份好了：$out（$(du -h "$out" | cut -f1)）"

# 服务器上只留最新的 3 份
ls -1t "$DIR"/aoi-*.sqlite | tail -n +$((KEEP_LOCAL + 1)) | xargs -r rm -f

# ---------- 传到 OSS ----------
if [ "$oss_ready" = no ]; then
    if [ "$REQUIRE_OSS" = yes ]; then
        log "服务器上还没配好 OSS（ossutil 或者配置没有）：先在 Mac 上跑一次 ./tools/deploy/setup-server.sh"
        exit 1
    fi
    log "没配 OSS，只在服务器上备份"
    exit 0
fi
bucket=$(cat "$OSS_BUCKET_FILE")
oss() { ossutil -c "$OSS_CONF" "$@"; }

if ! oss cp "$out" "oss://$bucket/$OSS_PREFIX/$name" -f >/dev/null; then
    log "传到 OSS 没成功（oss://$bucket/$OSS_PREFIX/$name）。服务器上那份还在：$out"
    exit 1
fi
log "传到 OSS 了：oss://$bucket/$OSS_PREFIX/$name"
echo "$stamp" > "$LAST_MARK"

# OSS 上只留最新的 10 份。文件名里是时间，按名字排就是按时间排
list=$(oss ls "oss://$bucket/$OSS_PREFIX/" | grep -o 'oss://[^[:space:]]*/aoi-[0-9]\{8\}-[0-9]\{6\}\.sqlite' | sort || true)
total=$(printf '%s\n' "$list" | grep -c . || true)
if [ "$total" -gt "$KEEP_OSS" ]; then
    printf '%s\n' "$list" | head -n $((total - KEEP_OSS)) | while read -r obj; do
        oss rm "$obj" -f >/dev/null && log "删掉 OSS 上旧的：$obj"
    done
fi
log "OSS 上现在有 $([ "$total" -gt "$KEEP_OSS" ] && echo "$KEEP_OSS" || echo "$total") 份"
