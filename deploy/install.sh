#!/usr/bin/env bash
# 在服务器上安装或更新（Ubuntu / Debian），首次安装和之后每次更新都运行它：
#   sudo bash deploy/install.sh            用 IP 访问，或更新代码
#   sudo bash deploy/install.sh 你的域名    绑定域名（之后再用 certbot 申请 HTTPS 证书）
# 安装位置：
#   /opt/wilderness/bin     服务端程序
#   /opt/wilderness/shared  配置文件 game-config.json
#   /opt/wilderness/www     网页（client/dist）
#   /opt/wilderness/data    账号存档，更新时不动
set -euo pipefail

PKG="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/wilderness
DOMAIN="${1:-}"
NGINX_CONF=/etc/nginx/sites-available/wilderness

# 在安装工具、停止服务或替换旧版本之前发现不完整的安装包。--check 不需要 root。
for file in server/build.sh server/src/main.cpp server/src/game/expedition.hpp server/src/game/siege_tides.hpp server/src/game/journey.cpp server/src/game/zodiac.hpp shared/game-config.json shared/gear.json \
            client/dist/index.html client/dist/campfire.svg deploy/nginx.conf deploy/wilderness.service deploy/backup.py \
            deploy/wilderness-backup.service deploy/wilderness-backup.timer; do
  if [[ ! -s "$PKG/$file" ]]; then
    echo "安装包缺少文件：$file" >&2
    exit 1
  fi
done
if ! compgen -G "$PKG/client/dist/assets/GameView-*.js" >/dev/null; then
  echo "安装包缺少战场资源，请重新打包" >&2
  exit 1
fi
# 这些图集由运行时按地图名拼接地址，Vite 不会检查它们是否在包里。
dist="$PKG/client/dist"
for image in camp siege/{isles,caldera,atlas,creatures,guardians,tactics,spells,map1,map2}; do
  if [[ ! -s "$dist/$image.png" || "$(head -c 8 "$dist/$image.png")" != $'\x89PNG\r\n\x1a' ]]; then
    echo "安装包缺少图片或 PNG 文件头无效：$image.png" >&2
    exit 1
  fi
done
# 地图与图标优先读取 WebP。PNG 仅供旧页面和解码失败回退，不能掩盖新版漏包。
for image in isles caldera atlas creatures guardians tactics spells; do
  file="$dist/siege/$image.webp"
  if [[ ! -s "$file" || "$(head -c 4 "$file")" != RIFF || "$(dd if="$file" bs=1 skip=8 count=4 2>/dev/null)" != WEBP ]]; then
    echo "安装包缺少图片或 WebP 文件头无效：siege/$image.webp" >&2
    exit 1
  fi
done
# 核对实际被引用的哈希文件，避免旧版同名前缀文件掩盖缺少的新分包。
if ! chunks=$(LC_ALL=C grep -hEo '[[:alnum:]_][[:alnum:]_.-]*-[[:alnum:]_-]{8}\.(js|css)' \
    "$dist/index.html" "$dist"/assets/*.js | sort -u); then
  echo "无法读取前端入口及分包引用" >&2
  exit 1
fi
while IFS= read -r chunk; do
  if [[ ! -s "$dist/assets/$chunk" ]]; then
    echo "安装包缺少前端分包：$chunk" >&2
    exit 1
  fi
done <<< "$chunks"
if [[ "$DOMAIN" == --check ]]; then
  echo "安装包关键文件完整，未修改系统"
  exit 0
fi
if [[ -n "$DOMAIN" && ! "$DOMAIN" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]; then
  echo "请只填写域名，不含协议、路径或端口" >&2
  exit 1
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 sudo 运行：sudo bash $0 $*" >&2
  exit 1
fi

echo "== 1/5 安装 g++ 和 Nginx =="
if ! command -v g++ >/dev/null || ! command -v nginx >/dev/null || ! command -v python3 >/dev/null || [[ ! -f /usr/include/sqlite3.h ]]; then
  apt-get update
  apt-get install -y g++ nginx python3 libsqlite3-dev
fi

echo "== 2/5 编译服务端 =="
# 先在安装包里编译，编译失败时正在运行的旧版本不受影响
bash "$PKG/server/build.sh"
if [[ -e "$APP/data/accounts.json" && ! -e "$APP/data/accounts.sqlite3" ]]; then
  echo "检测到旧账号，请先按 deploy/README.md 停服、备份和离线迁移，未替换现有游戏。" >&2
  exit 1
fi

echo "== 3/5 复制文件到 $APP =="
id wilderness >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin wilderness
mkdir -p "$APP/bin" "$APP/data"
chown wilderness:wilderness "$APP/data"
chmod 700 "$APP/data"
install -d -m 700 -o wilderness -g wilderness "$APP/backups"
# 先在同一文件系统写好整个版本，磁盘不足时不动当前文件；换下的版本保留供人工回退。
STAGE="$(mktemp -d "$APP/release.XXXXXXXX")"
install -m 755 "$PKG/server/build/wilderness-server" "$STAGE/wilderness-server"
cp -r "$PKG/shared" "$STAGE/shared"
cp -r "$PKG/client/dist" "$STAGE/www"
chmod -R a+rX "$STAGE/shared" "$STAGE/www"
if [[ -f "$APP/bin/wilderness-server" ]]; then
  ln "$APP/bin/wilderness-server" "$STAGE/previous-server"
fi
if [[ -f /etc/systemd/system/wilderness.service ]]; then
  cp /etc/systemd/system/wilderness.service "$STAGE/previous.service"
fi
if [[ -d "$APP/shared" ]]; then mv "$APP/shared" "$STAGE/previous-shared"; fi
if [[ -d "$APP/www" ]]; then mv "$APP/www" "$STAGE/previous-www"; fi
mv "$STAGE/shared" "$APP/shared"
mv "$STAGE/www" "$APP/www"
mv -f "$STAGE/wilderness-server" "$APP/bin/wilderness-server"
echo "本次换下的文件（如有）保留在 $STAGE，确认新版本可用后可归档。"

echo "== 4/5 启动服务端 =="
cp "$PKG/deploy/wilderness.service" /etc/systemd/system/wilderness.service
install -m 644 "$PKG/deploy/backup.py" "$APP/bin/backup.py"
cp "$PKG/deploy/wilderness-backup.service" "$PKG/deploy/wilderness-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable wilderness >/dev/null 2>&1
systemctl restart wilderness
systemctl enable --now wilderness-backup.timer

echo "== 5/5 配置 Nginx =="
# 首次安装或指定了域名时才写站点配置；平时更新不动它，免得覆盖 certbot 加上的 HTTPS 设置
if [ -n "$DOMAIN" ] && [ -f "$NGINX_CONF" ] && grep -q ssl_certificate "$NGINX_CONF"; then
  echo "已经配置过 HTTPS，不改 Nginx 配置。要换域名请先删掉 $NGINX_CONF 再运行"
elif [ -n "$DOMAIN" ] || [ ! -f "$NGINX_CONF" ]; then
  sed "s/__SERVER_NAME__/${DOMAIN:-_}/" "$PKG/deploy/nginx.conf" > "$NGINX_CONF"
  ln -sf "$NGINX_CONF" /etc/nginx/sites-enabled/wilderness
  # 默认站点也监听 80 端口，会和我们的配置冲突
  rm -f /etc/nginx/sites-enabled/default
fi
nginx -t
systemctl reload nginx

sleep 1
if systemctl is-active --quiet wilderness; then
  echo
  echo "安装完成。浏览器打开 http://${DOMAIN:-服务器的公网IP}"
  echo "查看服务端日志：journalctl -u wilderness -f"
else
  echo "服务端没有启动成功，日志如下：" >&2
  journalctl -u wilderness -n 30 --no-pager >&2
  exit 1
fi
