#!/usr/bin/env bash
# 在你的 Mac 上运行：把贴图（apps/frontend/public/game-assets）传到服务器的 /srv/aoi/shared/game-assets。
#   ./tools/deploy/upload-assets.sh                              传到 server.env 那台
#   AOI_ENV=server.env.old ./tools/deploy/upload-assets.sh       传到旧服务器
# 贴图不进 git，GitHub 上自动部署时拿不到，所以每台服务器上放一份，每个版本的网页链接过去（见 deploy.sh）。
# 第一次部署之前跑一次；以后贴图有变化（重新生成了、加了新图）再跑。网页不用重新部署，马上生效。
source "$(dirname "$0")/common.sh"

SRC="$REPO_DIR/apps/frontend/public/game-assets"
if [ ! -d "$SRC" ]; then
    echo "找不到 apps/frontend/public/game-assets（贴图）。先按前端说明 08 生成贴图"
    exit 1
fi

step "传贴图到 $SERVER_IP:$AOI_ROOT/shared/game-assets（$(du -shL "$SRC" | cut -f1)）"
# -h：game-assets 是个链接的话，传链接指向的那些文件；先传到 .new，全传完再换过去，传一半断了也不影响网站
remote "rm -rf $AOI_ROOT/shared/game-assets.new && mkdir -p $AOI_ROOT/shared/game-assets.new"
COPYFILE_DISABLE=1 tar -ch -C "$SRC" . | remote "tar -x --warning=no-unknown-keyword -C $AOI_ROOT/shared/game-assets.new"
remote "set -e
    cd $AOI_ROOT/shared
    chmod -R a+rX game-assets.new          # Caddy（网页服务器）要能读
    rm -rf game-assets.old
    [ -d game-assets ] && mv game-assets game-assets.old
    mv game-assets.new game-assets
    rm -rf game-assets.old
    echo 传好了：\$(find game-assets -type f | wc -l) 个文件"
