#!/usr/bin/env bash
# 在服务器上运行（setup-server.sh 会把它传上去，用 sudo 运行）。
# 把一台新装的 Ubuntu 准备好：装 Node、pm2、Caddy、sqlite3，开防火墙，建目录，设定时备份（每 3 天一次）。
# 重复运行也没关系：已经做过的步骤会跳过。
set -euo pipefail

AOI_USER="${1:-ubuntu}"     # 平时登录、跑游戏服务器的用户（setup-server.sh 传进来）
# 下面三个由 setup-server.sh 从 server.env 传进来（环境变量），空着就跳过对应的步骤
NPM_REGISTRY="${NPM_REGISTRY:-}"   # npm 从哪下载依赖；空着就用默认的 npmjs
OSS_BUCKET="${OSS_BUCKET:-}"       # 存档备份放到哪个 OSS 存储空间（bucket）
OSS_REGION="${OSS_REGION:-}"       # 它在哪个地域，比如 cn-shanghai（要和这台服务器同一个地域，走内网）
OSS_PREFIX="${OSS_PREFIX:-backups}"  # 放在存储空间的哪个文件夹：新服务器 backups，旧服务器 old-backups
OSS_PUBLIC="${OSS_PUBLIC:-}"       # yes：这台服务器和存储空间不在同一个地域，走外网地址（旧服务器）
BACKUP_CRON="${BACKUP_CRON:-0 4 */3 * *}"   # 定时备份多久一次（cron 写法）。旧服务器过渡期每 10 分钟：*/10 * * * *
OSSUTIL_VERSION=2.4.1
OSSUTIL_SHA256=57ee4c56796a40144acd6b0b96b53b4ba75e5cec09c01d8d0313c09a5524022f
AOI_ROOT=/srv/aoi
NODE_MAJOR=22
export DEBIAN_FRONTEND=noninteractive

step() { printf '\n\033[1;34m[服务器] %s\033[0m\n' "$*"; }

step "时区设成北京时间（备份文件名里的日期用它）"
timedatectl set-timezone Asia/Shanghai || true
systemctl restart cron || true   # 定时任务按新时区算

step "内存小于 2GB 的话，加 2GB 交换空间（swap），免得装依赖时内存不够"
mem_kb=$(awk '/MemTotal/ {print $2}' /proc/meminfo)
if [ "$mem_kb" -lt 2000000 ] && ! swapon --show | grep -q /swapfile; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    echo "加好了"
else
    echo "不用加"
fi

step "装基础工具"
apt-get update -y
apt-get install -y curl ca-certificates gnupg debian-keyring debian-archive-keyring \
    apt-transport-https sqlite3 unzip iptables-persistent netfilter-persistent

step "装 Node.js $NODE_MAJOR"
if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" = "$NODE_MAJOR" ]; then
    echo "已经有了：$(node -v)"
else
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    apt-get install -y nodejs
    node -v
fi

step "npm 下载依赖用哪个源"
if [ -n "$NPM_REGISTRY" ]; then
    # 国内的服务器连 npmjs 很慢，换成国内的镜像。写在全局配置里，root 和别的用户、以后 deploy.sh 装依赖都用它
    npm config set registry "$NPM_REGISTRY" --location=global
fi
echo "$(npm config get registry)"

step "装 pm2（让游戏服务器一直跑着），并设成开机自动启动"
command -v pm2 >/dev/null || npm install -g pm2
pm2 startup systemd -u "$AOI_USER" --hp "$(getent passwd "$AOI_USER" | cut -d: -f6)" >/dev/null
echo "好了"

step "装 Caddy（网页服务器，自动 HTTPS）"
if command -v caddy >/dev/null; then
    echo "已经有了：$(caddy version)"
else
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
        | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
        > /etc/apt/sources.list.d/caddy-stable.list
    chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y
    apt-get install -y caddy
fi

step "打开防火墙的 80、443 端口（甲骨文的 Ubuntu 默认只开了 22）"
for port in 80 443; do
    if iptables -C INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT 2>/dev/null; then
        echo "$port 已经开了"
    else
        # 要插在那条“其余全部拒绝”（REJECT）规则前面才有用
        line=$(iptables -L INPUT --line-numbers -n | awk '$2 == "REJECT" { print $1; exit }')
        if [ -n "$line" ]; then
            iptables -I INPUT "$line" -p tcp -m state --state NEW --dport "$port" -j ACCEPT
        else
            iptables -A INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT
        fi
        echo "$port 打开了"
    fi
done
netfilter-persistent save   # 存起来，重启以后还在

step "建目录 $AOI_ROOT"
mkdir -p "$AOI_ROOT/releases" "$AOI_ROOT/data" "$AOI_ROOT/backups"
if [ -s "$AOI_ROOT/service-user" ]; then
    # 游戏服务器已经换成普通用户跑了（run-as-service-user.sh 写的 service-user）：存档目录是那个用户的。
    # 不能先整个改成 $AOI_USER 再改回去：中间那一会儿游戏服务器写不了存档
    chown "$AOI_USER:$AOI_USER" "$AOI_ROOT"
    chown -R "$AOI_USER:$AOI_USER" "$AOI_ROOT/releases" "$AOI_ROOT/backups"
    chown -R "$(cat "$AOI_ROOT/service-user"):" "$AOI_ROOT/data"
else
    chown -R "$AOI_USER:$AOI_USER" "$AOI_ROOT"
fi
chmod 755 "$AOI_ROOT" "$AOI_ROOT/releases"          # Caddy 要能读到网页文件
chmod 750 "$AOI_ROOT/data" "$AOI_ROOT/backups"      # 存档只有自己能看
ls -l "$AOI_ROOT"

step "存档备份传到 OSS（阿里云对象存储）"
if [ -z "$OSS_BUCKET" ]; then
    echo "server.env 里没写 OSS_BUCKET，跳过：备份只存在服务器上"
else
    : "${OSS_REGION:?server.env 里写了 OSS_BUCKET，也要写 OSS_REGION（比如 cn-shanghai）}"
    if command -v ossutil >/dev/null && ossutil version 2>/dev/null | grep -q "$OSSUTIL_VERSION"; then
        echo "ossutil 已经有了"
    else
        tmp=$(mktemp -d)
        curl -fsSL -o "$tmp/ossutil.zip" "https://gosspublic.alicdn.com/ossutil/v2/$OSSUTIL_VERSION/ossutil-$OSSUTIL_VERSION-linux-amd64.zip"
        echo "$OSSUTIL_SHA256  $tmp/ossutil.zip" | sha256sum -c --quiet   # 下载下来的和官网写的一样才装
        unzip -q "$tmp/ossutil.zip" -d "$tmp"
        install -m 755 "$tmp/ossutil-$OSSUTIL_VERSION-linux-amd64/ossutil" /usr/local/bin/ossutil
        rm -rf "$tmp"
        echo "装好了：$(ossutil version 2>/dev/null | head -1)"
    fi
    # 用这台服务器绑的 RAM 角色登录 OSS：服务器上不放 AccessKey。走内网，不花流量费
    write_conf() {
        cat > "$AOI_ROOT/ossutil.conf" <<CONF
[default]
mode = $1
region = $OSS_REGION
endpoint = $endpoint
CONF
        chown "$AOI_USER:" "$AOI_ROOT/ossutil.conf"
        chmod 600 "$AOI_ROOT/ossutil.conf"
    }
    if [ "$OSS_PUBLIC" = yes ]; then
        endpoint="https://oss-$OSS_REGION.aliyuncs.com"             # 外网：不在同一个地域
    else
        endpoint="https://oss-$OSS_REGION-internal.aliyuncs.com"    # 内网：同一个地域，不花流量费
    fi
    echo "$OSS_BUCKET" > "$AOI_ROOT/oss-bucket"
    echo "$OSS_PREFIX" > "$AOI_ROOT/oss-prefix"
    ok=""
    # 两种取角色的方式都试一下：新实例有的只认加固模式（Ali-EcsRamRole）
    for mode in EcsRamRole Ali-EcsRamRole; do
        write_conf "$mode"
        if ossutil -c "$AOI_ROOT/ossutil.conf" ls "oss://$OSS_BUCKET/$OSS_PREFIX/" >/dev/null 2>"$AOI_ROOT/ossutil.err"; then
            ok=$mode; break
        fi
    done
    if [ -n "$ok" ]; then
        rm -f "$AOI_ROOT/ossutil.err"
        echo "连上 OSS 了：oss://$OSS_BUCKET/$OSS_PREFIX/（$ok，$endpoint）"
    else
        echo "连不上 OSS，报错是："
        cat "$AOI_ROOT/ossutil.err"
        echo "多半是 RAM 角色没绑到这台服务器、角色没给这个存储空间的权限、或者存储空间名字/地域写错了。"
        echo "照《改动说明-存档备份放到OSS》检查一遍，改好再跑一次 setup-server.sh"
        exit 1
    fi
fi

# 默认 0 4 */3 * *：每 3 天凌晨 4 点（第三格 */3：每个月的 1、4、7 … 28、31 号，月底到下个月 1 号会隔得短一点）
step "定时备份存档（$BACKUP_CRON），以及换服务器过渡期的看门狗"
backup_line="$BACKUP_CRON bash $AOI_ROOT/current/tools/deploy/server-backup.sh >> $AOI_ROOT/backups/backup.log 2>&1"
# 看门狗：只在“转给旧服务器”模式下干活，平时一启动就退出（见 server-watchdog.sh）
watchdog_line="* * * * * bash $AOI_ROOT/current/tools/deploy/server-watchdog.sh >> $AOI_ROOT/backups/watchdog.log 2>&1"
( crontab -u "$AOI_USER" -l 2>/dev/null | grep -v -e 'server-backup.sh' -e 'server-watchdog.sh' || true
  echo "$backup_line"
  echo "$watchdog_line" ) | crontab -u "$AOI_USER" -
crontab -u "$AOI_USER" -l

step "服务器准备好了"
