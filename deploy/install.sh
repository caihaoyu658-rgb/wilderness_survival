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

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 sudo 运行：sudo bash $0 $*" >&2
  exit 1
fi

PKG="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/wilderness
DOMAIN="${1:-}"
NGINX_CONF=/etc/nginx/sites-available/wilderness

echo "== 1/5 安装 g++ 和 Nginx =="
if ! command -v g++ >/dev/null || ! command -v nginx >/dev/null; then
  apt-get update
  apt-get install -y g++ nginx
fi

echo "== 2/5 编译服务端 =="
# 先在安装包里编译，编译失败时正在运行的旧版本不受影响
bash "$PKG/server/build.sh"

echo "== 3/5 复制文件到 $APP =="
id wilderness >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin wilderness
mkdir -p "$APP/bin" "$APP/data"
chown wilderness:wilderness "$APP/data"
chmod 700 "$APP/data"
# 正在运行的程序文件不能直接覆盖，先复制成新文件再改名替换
cp "$PKG/server/build/wilderness-server" "$APP/bin/wilderness-server.new"
mv -f "$APP/bin/wilderness-server.new" "$APP/bin/wilderness-server"
rm -rf "$APP/shared" "$APP/www"
cp -r "$PKG/shared" "$APP/shared"
cp -r "$PKG/client/dist" "$APP/www"

echo "== 4/5 启动服务端 =="
cp "$PKG/deploy/wilderness.service" /etc/systemd/system/wilderness.service
systemctl daemon-reload
systemctl enable wilderness >/dev/null 2>&1
systemctl restart wilderness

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
