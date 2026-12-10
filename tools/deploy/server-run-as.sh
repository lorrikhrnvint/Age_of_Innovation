#!/usr/bin/env bash
# 在服务器上运行（run-as-service-user.sh 会把它传上去，用 root 运行）。
# 让游戏服务器从 root 换成一个普通用户来跑；或者换回 root。
#   bash server-run-as.sh switch    换成普通用户（aoi）
#   bash server-run-as.sh undo      换回 root
#
# 换过去做四件事：
#   1. 建一个不能登录的普通用户 aoi（已经有了就不再建）
#   2. 把存档目录 /srv/aoi/data 交给它（游戏服务器只需要能写这一个目录）
#   3. 写一个记号 /srv/aoi/service-user（里面是用户名）。ecosystem.config.cjs 看到它，就让 pm2 用这个用户跑游戏服务器
#   4. 把游戏服务器整个重新启动一次（光 reload 换不了账号），然后检查：是不是这个用户在跑、连不连得上、存档写不写得了
# 第 4 步里有一样不对，就自动换回 root，把原因打出来。
#
# 重复运行没关系：已经做过的步骤会跳过。
set -euo pipefail

# 先站到 / 这个目录：ssh 进来时站在 /root，普通用户进不去 /root，
# 下面用普通用户身份跑的 find 会因此报一句“回不到原来的目录”，被当成“有文件读不到”
cd /

ACTION="${1:-switch}"
SVC=aoi                      # 跑游戏服务器的普通用户
SVC_HOME=/var/lib/aoi        # 它的家目录（pm2 会把 HOME 设成这里）
AOI_ROOT=/srv/aoi
MARK="$AOI_ROOT/service-user"
ECO="$AOI_ROOT/current/tools/deploy/ecosystem.config.cjs"
DATA="$AOI_ROOT/data"
DB="$DATA/aoi.sqlite"

step() { printf '\n\033[1;34m[服务器] %s\033[0m\n' "$*"; }

# 用那个普通用户的身份执行一条命令
as_svc() {
    if command -v runuser >/dev/null; then runuser -u "$SVC" -- "$@"; else sudo -u "$SVC" -- "$@"; fi
}

# 游戏服务器这个进程现在是哪个账号在跑；没在跑是空的
proc_user() {
    local pid
    pid=$(pm2 pid aoi 2>/dev/null | tail -n 1 | tr -d ' ')
    if [ -z "$pid" ] || [ "$pid" = 0 ]; then return 0; fi
    ps -o user= -p "$pid" 2>/dev/null | tr -d ' ' || true
}

# 等游戏服务器起来（最多 30 秒）
wait_up() {
    local i
    for i in $(seq 1 30); do
        if curl -fsS http://localhost:2567/hi >/dev/null 2>&1; then return 0; fi
        sleep 1
    done
    return 1
}

# 整个重新启动：删掉 pm2 里记着的那一份，照 ecosystem.config.cjs 重新来。只有这样换的账号才生效
restart_fresh() {
    pm2 delete aoi >/dev/null 2>&1 || true
    pm2 start "$ECO" >/dev/null || return 1
    # 记下来：服务器重启以后 pm2 照这一份把游戏服务器拉起来
    pm2 save >/dev/null || echo "注意：pm2 save 没成功，服务器重启以后可能回到旧的设置。补一次：./tools/deploy/ssh.sh pm2 save"
}

# 换回 root：去掉记号，重新启动。起没起来由后面的 wait_up 来看
back_to_root() {
    rm -f "$MARK"
    restart_fresh || true
}

if [ "$(id -u)" != 0 ]; then
    echo "这个脚本要用 root 运行"
    exit 1
fi
if [ ! -f "$ECO" ]; then
    echo "找不到 ${ECO}：先用 deploy.sh 部署一次"
    exit 1
fi
if ! grep -q "service-user" "$ECO"; then
    echo "服务器上现在这个版本还不认 service-user 这个记号。"
    echo "先把这次的改动提交、用 deploy.sh 部署一次，再跑这个脚本。现在什么都没动"
    exit 1
fi
if ! pm2 describe aoi >/dev/null 2>&1; then
    echo "pm2 里没有 aoi 这个进程：先用 deploy.sh 部署一次。现在什么都没动"
    exit 1
fi

# ---------- 换回 root ----------
if [ "$ACTION" = undo ]; then
    step "换回 root：去掉记号，重新启动游戏服务器（正在玩的人会断几秒，自动连回来）"
    back_to_root
    if wait_up; then
        echo "换回来了。游戏服务器现在是 $(proc_user) 在跑"
        echo "（用户 $SVC 和存档目录的归属没有动：root 什么都能读写，不受影响。以后想再换过去，重新跑一次就行）"
        exit 0
    fi
    echo "30 秒还没起来，看看日志："
    pm2 logs aoi --lines 40 --nostream || true
    exit 1
fi
if [ "$ACTION" != switch ]; then
    echo "用法：bash server-run-as.sh switch | undo"
    exit 1
fi

# ---------- 换成普通用户 ----------
before=$(proc_user)
echo "游戏服务器现在是 ${before:-（没在跑）} 在跑"
if [ "$before" = "$SVC" ] && [ -s "$MARK" ]; then
    echo "已经是 $SVC 在跑了，不用再换"
    exit 0
fi

step "1/4 建普通用户 $SVC"
if id "$SVC" >/dev/null 2>&1; then
    echo "已经有了：$(id "$SVC")"
else
    useradd --system --user-group --create-home --home-dir "$SVC_HOME" --shell /usr/sbin/nologin "$SVC"
    echo "建好了：$(id "$SVC")（不能登录，没有 sudo）"
fi
home=$(getent passwd "$SVC" | cut -d: -f6)
mkdir -p "$home"
chown "$SVC:" "$home"

step "换之前先看：$SVC 读不读得到游戏服务器的代码"
# 链接（symlink）不跟过去：存档目录那个链接这时候还是 root 的，跟过去会误报
unreadable=$(as_svc find "$AOI_ROOT/current/apps/backend/src" "$AOI_ROOT/current/apps/backend/package.json" \
    "$AOI_ROOT/current/packages" "$AOI_ROOT/current/node_modules" "$ECO" \
    -type l -prune -o ! -readable -print -quit 2>&1 || true)
if [ -n "$unreadable" ]; then
    echo "有 $SVC 读不到的文件，比如：$unreadable"
    echo "先让代码对所有用户可读，再跑这个脚本："
    echo "    ./tools/deploy/ssh.sh chmod -R a+rX $AOI_ROOT/releases"
    echo "现在除了建好用户，别的什么都没动；游戏服务器还是原来那样在跑"
    exit 1
fi
echo "读得到"

step "2/4 把存档目录 $DATA 交给 $SVC"
chown -R "$SVC:" "$DATA"
chmod 750 "$DATA"
ls -ld "$DATA"

step "3/4 写记号 $MARK"
echo "$SVC" > "$MARK"
chmod 644 "$MARK"

step "4/4 重新启动游戏服务器（正在玩的人会断几秒，自动连回来），然后检查"
problem=""
if ! restart_fresh; then
    problem="pm2 没能用 $SVC 把游戏服务器启动起来"
elif ! wait_up; then
    problem="用 $SVC 启动以后，30 秒还连不上游戏服务器"
elif [ "$(proc_user)" != "$SVC" ]; then
    problem="启动了，但跑它的账号是 $(proc_user)，不是 $SVC"
elif ! as_svc test -w "$DATA"; then
    problem="$SVC 写不了存档目录 $DATA"
elif [ -f "$DB" ] && ! as_svc test -w "$DB"; then
    problem="$SVC 写不了存档文件 $DB"
fi

if [ -n "$problem" ]; then
    echo
    echo "没换成：$problem"
    echo "最近的日志："
    pm2 logs aoi --lines 40 --nostream || true
    echo
    echo "现在换回 root……"
    back_to_root
    if wait_up; then
        echo "已经换回 root，游戏服务器在跑（$(proc_user)）。把上面的日志发给 Claude 看"
    else
        echo "换回 root 以后也没起来！马上看：./tools/deploy/ssh.sh pm2 logs aoi --lines 80"
    fi
    exit 1
fi

echo "换好了：游戏服务器现在是 $(proc_user) 在跑"
echo "  连得上：是"
echo "  存档目录和存档文件 $SVC 写得了：是"
echo "以后 deploy.sh、备份、恢复都照旧用。要换回 root：./tools/deploy/run-as-service-user.sh --undo"
