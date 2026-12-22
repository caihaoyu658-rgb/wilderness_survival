# 部署到线上服务器

把游戏放到一台 Linux 云服务器（Ubuntu 22.04 / 24.04）上，玩家用浏览器访问 `http://服务器IP` 或你的域名就能玩。

```
浏览器 ──80/443──→ Nginx ──┬─ 网页文件：/opt/wilderness/www
                          └─ /ws 转发 → 127.0.0.1:3000 服务端（systemd 管理）
```

| 文件 | 作用 |
|---|---|
| `pack.ps1` | 在本机运行：打包前端，压缩成 `wilderness-deploy.tar.gz` |
| `install.sh` | 在服务器运行：安装 g++ 和 Nginx、编译服务端、复制文件、启动服务。首次安装和之后每次更新都用它 |
| `nginx.conf` | Nginx 站点配置：提供网页，转发 WebSocket |
| `wilderness.service` | systemd 服务：开机自启、崩溃自动重启 |

## 首次部署

**1. 本机打包**（PowerShell，在 `wilderness_survival` 目录下）

```powershell
powershell -ExecutionPolicy Bypass -File deploy\pack.ps1
```

**2. 上传到服务器**（把用户名和 IP 换成你自己的；腾讯云 Ubuntu 的默认用户名是 `ubuntu`）

```powershell
scp deploy\wilderness-deploy.tar.gz ubuntu@服务器IP:~/
```

**3. 在服务器上安装**（SSH 登录后）

```bash
rm -rf ~/wilderness-pkg && mkdir ~/wilderness-pkg && tar -xzf ~/wilderness-deploy.tar.gz -C ~/wilderness-pkg
sudo bash ~/wilderness-pkg/deploy/install.sh
```

**4. 开放端口**：在云服务器控制台的「防火墙」里放行 TCP 80 和 443。**不要**放行 3000，服务端只应该经过 Nginx 访问。

浏览器打开 `http://服务器IP` 就能玩了。

## 绑定域名和 HTTPS

不上 HTTPS 时登录密码是明文传输的，对外开放之前一定要配好。

1. 在域名的解析设置里加一条 A 记录，指向服务器 IP，等几分钟生效（`ping 你的域名` 能看到服务器 IP 就行）。
2. 在服务器上：

```bash
sudo bash ~/wilderness-pkg/deploy/install.sh 你的域名
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d 你的域名
```

certbot 会自动申请免费证书、改好 Nginx 配置，并定时续期。之后打开 `https://你的域名`，前端会自动改用 `wss://` 连接，不需要改代码。

## 更新代码

重复首次部署的 1～3 步（不带域名参数）。账号存档和 Nginx 配置（包括 HTTPS）不会被覆盖。

更新会重启服务端，正在进行的对局和房间会断开，最好挑没人玩的时候。

## 日常运维

```bash
journalctl -u wilderness -f          # 实时看服务端日志
sudo systemctl restart wilderness    # 重启服务端（改了 game-config.json 之后）
sudo systemctl status wilderness     # 看是否在运行
```

- **改数值**：改服务器上的 `/opt/wilderness/shared/game-config.json` 后重启服务端只对服务端生效；前端也读这个文件（打包时），所以正规做法是在本机改好再走一遍「更新代码」。
- **备份**：所有账号都在 `/opt/wilderness/data/accounts.json` 一个文件里，建议定期复制一份出来，例如每天凌晨备份一次：
  ```bash
  sudo crontab -e
  # 加一行：
  0 4 * * * cp /opt/wilderness/data/accounts.json /opt/wilderness/data/accounts.$(date +\%F).json
  ```

## 已知不足

- 登录和注册没有频率限制，有人可以在一个连接上反复试密码。Nginx 只限制了每个 IP 同时最多 20 个连接
- 服务端没有处理停止信号，重启时可能丢掉最近 1 秒内的金币奖励（注册、购买是马上存盘的，不受影响）
- 服务端信任客户端上报的位置，改过的客户端可以穿墙、加速
