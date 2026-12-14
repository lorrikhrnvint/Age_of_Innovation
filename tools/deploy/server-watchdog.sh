#!/usr/bin/env bash
# 在新服务器上运行（定时任务每分钟一次，用 root）：过渡期看着旧服务器，它停了就自动切到新服务器。
#
# 只在“转给旧服务器”模式下干活（/srv/aoi/upstream 里有内容），平时直接退出。
# 每分钟连一次旧服务器的游戏服务器（https://旧网址/colyseus/hi）：
#   - 连上了：清零
#   - 连续 15 分钟都连不上：认为旧服务器停了，自动切过来：
#       1. 从 OSS 拿旧服务器最后传上来的那份存档（oss://存储空间/old-backups/），换成这台服务器的存档
#       2. 去掉 /srv/aoi/upstream，Caddy 改成用这台服务器自己的游戏
#     旧服务器每 10 分钟（有改动才）传一份，所以最多丢最近十来分钟的操作。
#     不想丢的话，趁旧服务器还在，在 Mac 上跑 switch-to-new.sh（先停旧的、再拿最新存档、再切）。
set -euo pipefail

AOI_ROOT=/srv/aoi
UP=$AOI_ROOT/upstream
COUNT=$AOI_ROOT/watchdog-fails
LIMIT=15
OSS_CONF=$AOI_ROOT/ossutil.conf
OLD_PREFIX=old-backups

[ -s "$UP" ] || exit 0

# 同一时间只跑一个（切换要一两分钟，别和下一分钟的叠在一起）
exec 9>"$AOI_ROOT/watchdog.lock"
flock -n 9 || exit 0
[ -s "$UP" ] || exit 0

log() { echo "$(date '+%F %T') $*"; }
read -r up_host up_ip < "$UP"

if curl -fsS -m 10 --resolve "$up_host:443:$up_ip" "https://$up_host/colyseus/hi" >/dev/null 2>&1; then
    rm -f "$COUNT"
    exit 0
fi
n=$(( $(cat "$COUNT" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$COUNT"
log "连不上旧服务器 $up_host（连续第 $n 分钟）"
[ "$n" -ge "$LIMIT" ] || exit 0

log "旧服务器连续 $LIMIT 分钟连不上，切到新服务器"
bucket=$(cat "$AOI_ROOT/oss-bucket" 2>/dev/null || true)
latest=""
if [ -n "$bucket" ] && [ -s "$OSS_CONF" ]; then
    latest=$(ossutil -c "$OSS_CONF" ls "oss://$bucket/$OLD_PREFIX/" 2>/dev/null \
        | grep -o 'oss://[^[:space:]]*/aoi-[0-9]\{8\}-[0-9]\{6\}\.sqlite' | sort | tail -1 || true)
fi
if [ -z "$latest" ]; then
    # 拿不到旧服务器的存档就不切：切过来是空的，比停着更糟
    log "OSS 上找不到旧服务器的存档（oss://$bucket/$OLD_PREFIX/），先不切。下一分钟再试"
    exit 1
fi

upload=$AOI_ROOT/data/aoi.sqlite.upload
ossutil -c "$OSS_CONF" cp "$latest" "$upload" -f >/dev/null
if ! sqlite3 "$upload" "SELECT count(*) FROM games" >/dev/null 2>&1; then
    rm -f "$upload"
    log "拿下来的 $latest 读不出来，先不切"
    exit 1
fi
log "用 $latest（$(sqlite3 "$upload" "SELECT count(*) FROM games") 局）"

# 先把这台服务器现在的存档留一份（过渡期它没人用，一般是空的）
bash "$AOI_ROOT/current/tools/deploy/server-backup.sh" || true

pm2 stop aoi >/dev/null
cd "$AOI_ROOT/data"
rm -f aoi.sqlite-journal aoi.sqlite-wal aoi.sqlite-shm
mv aoi.sqlite.upload aoi.sqlite
if [ -s "$AOI_ROOT/service-user" ]; then chown "$(cat "$AOI_ROOT/service-user"):" aoi.sqlite; fi
pm2 start aoi >/dev/null

rm -f "$UP" "$COUNT"
date '+%F %T' > "$AOI_ROOT/switched"     # 记一下：已经切过来了（deploy.sh 看到它就不会再转回旧服务器）
bash "$AOI_ROOT/current/tools/deploy/server-caddy.sh"
log "切好了：现在用的是新服务器自己的游戏"
