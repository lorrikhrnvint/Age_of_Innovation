#!/usr/bin/env bash
# 在你的 Mac 上运行：把最新的代码和网页传到服务器上，重启游戏服务器。
#   ./tools/deploy/deploy.sh
# 传上去的是“最后一次提交”的代码，所以先把改动提交了再部署。
source "$(dirname "$0")/common.sh"
cd "$REPO_DIR"

# step "检查：改动都提交了吗"
# if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
#     git status --short --untracked-files=no
#     echo "上面这些改动还没提交。先 git commit，再部署（服务器上跑的就是这次提交）"
#     exit 1
# fi
# if [ ! -d apps/frontend/public/game-assets ]; then
#     echo "找不到 apps/frontend/public/game-assets（贴图）。先按前端说明 08 生成贴图"
#     exit 1
# fi
commit=$(git rev-parse --short HEAD)
release="$(date +%Y%m%d-%H%M%S)-$commit"
echo "要部署的提交：$(git log -1 --format='%h %s')"

# step "跑一遍测试"
# npm test --silent

step "检查：服务器上有贴图吗"
# 贴图（官方美术）不进 git，GitHub 上部署时也拿不到，所以单独放在服务器的 $AOI_ROOT/shared/game-assets，
# 每个版本的网页里链接过去。贴图有变化时在 Mac 上跑 ./tools/deploy/upload-assets.sh
if ! remote "[ -d $AOI_ROOT/shared/game-assets ]"; then
    echo "服务器上还没有贴图（$AOI_ROOT/shared/game-assets）。先在 Mac 上跑一次：./tools/deploy/upload-assets.sh"
    exit 1
fi
echo "有"

# 首次部署时若服务器上还没有外置 fast-v14 WASM 权重，则从本机缓存（或 GitHub Actions runner 现拉校验）同步一份到 $AOI_ROOT/shared/external-ai
# 跨版本共用，避免国内服务器每次冷启去连 GitHub Release
if ! remote "[ -f $AOI_ROOT/shared/external-ai/aoi_core.wasm ] && [ -f $AOI_ROOT/shared/external-ai/fast-v14-iter0150-champion.json ]"; then
    if [ ! -f .cache/age-of-innovation-ai/aoi_core.wasm ] || [ ! -f .cache/age-of-innovation-ai/fast-v14-iter0150-champion.json ]; then
        step "拉取外置 fast-v14 WASM 与权重到本地缓存（用于同步给服务器）"
        npx tsx -e 'import { warmupExternalAoiAi } from "./packages/bot/src/externalAoiAi/runtime.ts"; warmupExternalAoiAi(["fastV14"]).then(() => process.exit(0)).catch((e) => { console.warn("[deploy] 预拉 fast-v14 失败（将跳过预同步）：", e); process.exit(0); });' || true
    fi
    if [ -f .cache/age-of-innovation-ai/aoi_core.wasm ] && [ -f .cache/age-of-innovation-ai/fast-v14-iter0150-champion.json ]; then
        step "首次同步外置 fast-v14 WASM 权重 → $AOI_ROOT/shared/external-ai"
        COPYFILE_DISABLE=1 tar -cz -C .cache/age-of-innovation-ai aoi_core.wasm fast-v14-iter0150-champion.json \
            | remote "set -e
                mkdir -p $AOI_ROOT/shared/external-ai
                tar -xz --no-same-owner --warning=no-unknown-keyword -C $AOI_ROOT/shared/external-ai
                chmod 755 $AOI_ROOT/shared/external-ai
                chmod 644 $AOI_ROOT/shared/external-ai/*"
    fi
fi

# 从 GitHub 上合进来的投稿（PR）里只有能力文件，不带登记表（packages/community/src/abilities/index.ts）：
# 好几条 PR 同时开着时都改它会互相冲突。所以打包网页之前照现在的文件重新生成一次（只看文件名，不运行能力文件）。
# 服务器上的那一份在下面“装依赖”那一步里再生成一次
step "生成登记表"
npm run gen -w packages/community --silent

step "打包网页"
npm run build -w apps/frontend

step "部署前先备份存档（服务器上留一份，再传到 OSS）"
backup_before_deploy

step "上传代码和网页 → $AOI_ROOT/releases/$release"
# 12-18：代码和网页先在本机放进一个临时目录，打成一个压缩包，一次传上去
# （原来是两个没压缩的包、连四次服务器；GitHub 的机器在海外、服务器在国内，这段很慢）。
# 服务器只跑游戏服务器、放打包好的网页，下面这些用不着，不传：
#   网页的源代码（apps/frontend/src、public；网页传的是打包好的 dist）、各处的测试、模板、
#   做贴图、地图、字体的工具，GitHub 的工作流。
# 要传的：apps/backend、packages/（不含测试）、tools/deploy（pm2 的配置、服务器上跑的脚本）、根目录的 package.json 和 package-lock.json，
#   还有 apps/frontend/package.json（npm 的 workspaces 要找得到它）
stage=$(mktemp -d)
# mktemp -d 建出来的目录只有自己能进（700）。压缩包里带着这个权限，服务器上解开以后整个版本目录就成了 700，
# 用普通用户 aoi 跑的游戏服务器、用 caddy 用户读网页的 Caddy 都进不去（12-18 部署挂了一次：找不到 tsx）
chmod 755 "$stage"
trap 'rm -rf "$stage" "$stage.tgz"; close_ssh' EXIT
git archive --format=tar HEAD -- . \
    ':(exclude)apps/frontend/src' ':(exclude)apps/frontend/public' \
    ':(glob,exclude)apps/*/test/**' ':(glob,exclude)packages/*/test/**' ':(exclude)packages/community/templates' \
    ':(exclude)tools/assets' ':(exclude)tools/maps' ':(exclude)tools/fonts' ':(exclude).github' \
    | tar -x -C "$stage"
mkdir "$stage/web"
# COPYFILE_DISABLE=1：别让 Mac 的 tar 夹带 ._ 开头的隐藏文件
# 贴图不传（服务器上有共用的一份），下面链接过去
COPYFILE_DISABLE=1 tar -c --exclude=./game-assets -C apps/frontend/dist . | tar -x -C "$stage/web"
COPYFILE_DISABLE=1 tar -c -C "$stage" . | gzip -6 > "$stage.tgz"
echo "压缩包 $(($(wc -c < "$stage.tgz") / 1024)) KB"
# --no-same-owner：解开的文件都归登录服务器的那个用户（root），不照搬打包那台机器上的用户编号。
#   代码要归 root，aoi 只能读、改不了（见《改动说明-游戏服务器换成普通用户跑》）
remote "set -e
    mkdir -p $AOI_ROOT/releases/$release
    tar -xz --no-same-owner --warning=no-unknown-keyword -C $AOI_ROOT/releases/$release
    chmod 755 $AOI_ROOT/releases/$release
    ln -sfn $AOI_ROOT/shared/game-assets $AOI_ROOT/releases/$release/web/game-assets" < "$stage.tgz"
rm -rf "$stage" "$stage.tgz"

step "在服务器上装依赖，切换到新版本，重启游戏服务器"
remote "set -e
    cd $AOI_ROOT/releases/$release
    ln -sfn $AOI_ROOT/data apps/backend/data          # 存档放在 releases 外面，换版本不会丢
    # --prefer-offline：服务器的 npm 缓存里有的包直接用，不再一个个去问镜像有没有更新（锁文件里版本是定死的）
    npm ci --workspace apps/backend --include-workspace-root --prefer-offline --no-audit --no-fund --loglevel=error
    node packages/community/scripts/gen-index.mjs     # 传上来的是提交里的那一份登记表，可能比能力文件旧（见上面“生成登记表”）
    # 编译 C++20 NN-Exp Gumbel-64 常驻推理进程（无 g++/clang++ 或编译失败时自动平滑退回纯 TS NN-Exp，不阻塞部署）
    if [ -f training/cpp_engine/build_worker.sh ] && { command -v g++ >/dev/null 2>&1 || command -v clang++ >/dev/null 2>&1; }; then
        bash training/cpp_engine/build_worker.sh || echo '[deploy] 警告：C++ worker 编译失败，NN-Exp 将回退纯 TS'
    else
        echo '[deploy] 提示：服务器未安装 g++/clang++，NN-Exp 将使用纯 TS（装完 g++ 重跑部署即可启用 C++ Gumbel-64）'
    fi
    # 切换之前先看新版本里有没有别的用户读不到的（游戏服务器用 aoi 跑，Caddy 用 caddy 用户读网页）。
    # 有就停在这里：还没切换，线上还是原来的版本（12-18 补）
    bad=\$(find $AOI_ROOT/releases/$release -type l -prune -o \\( -type d ! -perm -o+rx -o ! -type d ! -perm -o+r \\) -print -quit)
    if [ -n \"\$bad\" ]; then
        echo \"新版本里有别的用户读不到的文件：\${bad}。没有切换，线上还是原来的版本\"
        exit 1
    fi
    ln -sfn $AOI_ROOT/releases/$release $AOI_ROOT/current
    pm2 startOrReload $AOI_ROOT/current/tools/deploy/ecosystem.config.cjs --update-env
    pm2 save >/dev/null
    # 只留最近 2 个版本
    cd $AOI_ROOT/releases && ls -1 | sort | head -n -2 | xargs -r rm -rf"

step "更新 Caddy 配置"
render_caddy

step "检查游戏服务器起来了没有"
remote "for i in \$(seq 1 30); do
        if curl -fsS http://localhost:2567/hi >/dev/null 2>&1; then
            # 是哪个账号在跑（换成普通用户跑以后应该是 service-user 里写的那个，见 run-as-service-user.sh）
            who=\$(ps -o user= -p \"\$(pm2 pid aoi)\" 2>/dev/null | tr -d ' ' || true)
            echo \"游戏服务器在跑（账号：\${who:-不知道}）\"
            want=\$(cat $AOI_ROOT/service-user 2>/dev/null || true)
            if [ -n \"\$want\" ] && [ -n \"\$who\" ] && [ \"\$who\" != \"\$want\" ]; then
                echo \"注意：它应该用 \$want 跑，现在不是。在 Mac 上跑一次 ./tools/deploy/run-as-service-user.sh\"
            fi
            exit 0
        fi
        sleep 1
    done
    echo '30 秒还没起来，看看日志：'; pm2 logs aoi --lines 40 --nostream; exit 1"

step "部署好了：${SITE_URL}（一共 ${SECONDS} 秒）"
