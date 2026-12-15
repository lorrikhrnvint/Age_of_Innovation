#!/usr/bin/env bash
# 在你的 Mac 上运行：看提案箱里的投稿，把投稿的能力文件下载到仓库里（M7-6）。
#   ./tools/deploy/proposals.sh                     列出没处理完的投稿（收到、在做）
#   ./tools/deploy/proposals.sh list --all          连处理完的一起列
#   ./tools/deploy/proposals.sh pull a-xxxxxxxxxx   下载这一份（可以一次写好几个编号）
#   ./tools/deploy/proposals.sh pull --all          没处理完的全部下载
#
# pull 做两件事：把代码写成 packages/community/src/abilities/<能力名>.js；把这份投稿的状态从“收到”改成“在做”。
# 同名的文件已经在了、内容不一样：不动它，加 --force 才盖掉。
#
# 加 --local：不连服务器，读这台电脑上的开发库（本地开着开发服务器试投稿时用）。
# 换服务器的过渡期要读旧服务器：前面加 AOI_ENV=server.env.old（和别的脚本一样）。
#
# 脚本只把代码当文字写进文件，不运行它，也不重新生成登记表（abilities/index.ts）：
# 新文件没进登记表之前，开着的开发服务器、网页都不会加载它。下载下来的代码还没人看过，
# 先打开看一遍，再跑测试（跑测试会先重新生成登记表，从那以后测试、开发服务器、打包都会在你电脑上运行它）。
set -euo pipefail

usage() {
    sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
}

LOCAL=0
FORCE=""
ALL=0
CMD=""
IDS=""
for arg in "$@"; do
    case "$arg" in
        --local) LOCAL=1 ;;
        --force) FORCE="--force" ;;
        --all)   ALL=1 ;;
        list|pull)
            [ -z "$CMD" ] || usage
            CMD="$arg" ;;
        a-*)
            # 编号原样放进服务器上的命令里，只许投稿编号的写法
            if ! [[ "$arg" =~ ^a-[a-z0-9]{10}$ ]]; then
                echo "编号的写法不对（应该像 a-k3m9x2p7qd，用 list 看）"
                exit 1
            fi
            IDS="$IDS $arg" ;;
        *) usage ;;
    esac
done
CMD="${CMD:-list}"
if [ "$CMD" = list ]; then
    [ -z "$IDS" ] && [ -z "$FORCE" ] || usage
else
    # pull：要么写编号，要么 --all，不能都写、都不写
    if [ "$ALL" = 1 ]; then [ -z "$IDS" ] || usage; else [ -n "$IDS" ] || usage; fi
fi

if [ "$LOCAL" = 1 ]; then
    REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
    step() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
else
    source "$(dirname "$0")/common.sh"
fi

NODE_TS="node --no-warnings=ExperimentalWarning --import tsx"

# 在放存档的那一头跑 scripts/proposal.ts：服务器上；加了 --local 就是这台电脑上。
# 参数只有固定的几个词和上面核对过写法的编号，所以可以直接拼进服务器上的命令。
# 在服务器上用跑游戏服务器的那个用户去读写存档，存档文件的归属不会变（和 account.sh 一样）
server_run() {
    if [ "$LOCAL" = 1 ]; then
        (cd "$REPO_DIR/apps/backend" && $NODE_TS scripts/proposal.ts "$@")
    else
        remote "set -e
            cd $AOI_ROOT/current/apps/backend
            as=''
            if [ -s $AOI_ROOT/service-user ]; then as=\"sudo runuser -u \$(cat $AOI_ROOT/service-user) --\"; fi
            \$as $NODE_TS scripts/proposal.ts $*"
    fi
}

if [ "$CMD" = list ]; then
    if [ "$ALL" = 1 ]; then server_run list --all; else server_run list; fi
    exit 0
fi

if [ "$ALL" = 1 ]; then
    IDS=$(server_run ids)
    if [ -z "$IDS" ]; then
        echo "没有还没处理完的投稿"
        exit 0
    fi
    for id in $IDS; do
        if ! [[ "$id" =~ ^a-[a-z0-9]{10}$ ]]; then
            echo "服务器回的编号写法不对，先用 list 看看"
            exit 1
        fi
    done
fi

wrote=0
failed=0
for id in $IDS; do
    step "下载 $id"
    if ! line=$(server_run get "$id"); then
        failed=$((failed + 1))
        continue
    fi
    # 写文件的这一段在这台电脑上跑：只把代码当文字写进去，不加载、不运行（apps/backend/scripts/proposalSave.ts）
    rc=0
    printf '%s\n' "$line" | (cd "$REPO_DIR/apps/backend" && $NODE_TS scripts/proposalSave.ts $FORCE) || rc=$?
    if [ "$rc" -eq 0 ]; then
        wrote=$((wrote + 1))
        server_run doing "$id" || echo "状态没改成，到提案箱里手动改一下"
    else
        failed=$((failed + 1))
    fi
done

if [ "$wrote" -gt 0 ]; then
    cat <<'NEXT'

接下来：
  1. 先打开上面写好的文件，把代码看一遍。它还没人看过，下一步跑测试就会在你电脑上运行它
  2. npm test -w packages/community     会先重新生成登记表；新文件自动进“能力文件都要过的检查”和随机拼派系的测试
  3. 提交、push，CI 过了批准部署
  4. 部署好了，到提案箱把状态改成“已上线”
NEXT
fi
if [ "$failed" -gt 0 ]; then
    echo "有 $failed 份没下载成"
    exit 1
fi
