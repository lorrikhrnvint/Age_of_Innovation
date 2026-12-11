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

step "打包网页"
npm run build -w apps/frontend

# step "部署前先把服务器上的存档备份到这台 Mac 的 backups/"
# backup_to_mac

step "上传代码和网页 → $AOI_ROOT/releases/$release"
remote "mkdir -p $AOI_ROOT/releases/$release/web"
git archive --format=tar HEAD | remote "tar -x -C $AOI_ROOT/releases/$release"
# COPYFILE_DISABLE=1：别让 Mac 的 tar 夹带 ._ 开头的隐藏文件
COPYFILE_DISABLE=1 tar -c -C apps/frontend/dist . \
    | remote "tar -x --warning=no-unknown-keyword -C $AOI_ROOT/releases/$release/web"

step "在服务器上装依赖，切换到新版本，重启游戏服务器"
remote "set -e
    cd $AOI_ROOT/releases/$release
    ln -sfn $AOI_ROOT/data apps/backend/data          # 存档放在 releases 外面，换版本不会丢
    npm ci --workspace apps/backend --include-workspace-root --no-audit --no-fund --loglevel=error
    ln -sfn $AOI_ROOT/releases/$release $AOI_ROOT/current
    pm2 startOrReload $AOI_ROOT/current/tools/deploy/ecosystem.config.cjs --update-env
    pm2 save >/dev/null
    # 只留最近 3 个版本
    cd $AOI_ROOT/releases && ls -1 | sort | head -n -3 | xargs -r rm -rf"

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

step "部署好了：$SITE_URL"
