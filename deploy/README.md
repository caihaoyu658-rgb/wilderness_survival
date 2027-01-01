# 部署到线上服务器

本说明用于技术部署，不是对公网开放的授权。建议先在访问受限的独立环境中部署，确认发行资质、实名与防沉迷、隐私要求、HTTPS 和恢复演练后再决定是否开放注册。下面的 HTTP 地址仅用于连通性验证，不要通过明文连接提交账号密码。

把游戏放到一台 Linux 云服务器（Ubuntu 22.04 / 24.04）上，玩家用浏览器访问 `http://服务器IP` 或你的域名就能玩。

```
浏览器 ──80/443──→ Nginx ──┬─ 网页文件：/opt/wilderness/www
                          └─ /ws 转发 → 127.0.0.1:3000 服务端（systemd 管理）
```

| 文件 | 作用 |
|---|---|
| `pack.ps1` | 在本机运行：打包前端，压缩成 `wilderness-deploy.tar.gz` |
| `install.sh` | 在服务器运行：安装 g++、SQLite 开发包、Python 和 Nginx，编译服务端、复制文件、启动服务 |
| `backup.py`、`wilderness-backup.*` | 制作、验证和轮换 SQLite 快照，恢复只写新文件 |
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

**3. 在服务器上安装**（SSH 登录后，先用独立测试机演练；脚本会配置 Nginx 默认站点）

```bash
pkg=$(mktemp -d "$HOME/wilderness-pkg.XXXXXXXX")
tar -xzf ~/wilderness-deploy.tar.gz -C "$pkg"
bash "$pkg/deploy/install.sh" --check
sudo bash "$pkg/deploy/install.sh"
```

**4. 开放端口**：在云服务器控制台的「防火墙」里放行 TCP 80 和 443。**不要**放行 3000，服务端只应该经过 Nginx 访问。

浏览器打开 `http://服务器IP` 就能玩了。

## 绑定域名和 HTTPS

不上 HTTPS 时登录密码是明文传输的，对外开放之前一定要配好。

1. 在域名的解析设置里加一条 A 记录，指向服务器 IP，等几分钟生效（`ping 你的域名` 能看到服务器 IP 就行）。
2. 在服务器上：

```bash
sudo bash "$pkg/deploy/install.sh" 你的域名
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d 你的域名
```

certbot 会自动申请免费证书、改好 Nginx 配置，并定时续期。之后打开 `https://你的域名`，前端会自动改用 `wss://` 连接，不需要改代码。

## 更新代码

### 从旧的 JSON 版本升级（只做一次）

新版将一个账号的版本化数据保存在 SQLite 的一行中。单进程更新，交易和登录立即提交，战斗奖励合并写入。不要同时启动两个游戏进程使用同一份数据库。检测到只有 `accounts.json` 没有 `accounts.sqlite3` 时，安装脚本会在新程序编译好后停止，不替换旧程序；游戏进程也不会当空档启动。

迁移前先公告停机，确认无人在线，将旧程序、存档和 `balance.json`（如有）备份到服务器以外。下面的 `$pkg` 是前面解压出的目录，确认新程序已编译。每一步都必须成功才继续：

```bash
sudo systemctl stop wilderness
sudo install -m 755 "$pkg/server/build/wilderness-server" /opt/wilderness/bin/wilderness-migrate
sudo -u wilderness /opt/wilderness/bin/wilderness-migrate \
  --config /opt/wilderness/shared/game-config.json \
  --import-json /opt/wilderness/data/accounts.json \
  --data /opt/wilderness/data/accounts.sqlite3
# 核对导入的账号总数后，再运行更新脚本
sudo bash "$pkg/deploy/install.sh"
```

迁移不会启动网络服务，不会改写旧 JSON，也不会覆盖目标库。迁移失败时应保留源数据，检查报错和目标文件，未核实前不要继续安装。原 JSON 是迁移时的静态副本，之后不再同步。新版本有实际交易后不能直接切回旧 JSON。

### 常规版本更新

RC4 需同时更新网页和服务端才能体验「借来的黎明」。渡灯使用现有移动和召唤消息，附加状态由服务端下发；旧网页看不到渡灯预告。请提醒仍停留在旧页面的玩家刷新。四封来信是浏览器本地收藏，不在服务器备份内。本次无需改库。

RC3 在原 SQLite 账号记录里增加任务、成就和活动统计。旧库不必重新导入，旧账号的注册日期与历史进度不补算。升级前先验证备份，回退时不要让旧版程序直接写入新版存档，否则可能丢失领取记录。确认服务端时区后再开放登录，任务刷新和运营统计都使用服务器本地日期。

重复首次部署的 1～3 步（不带域名参数）。账号存档和 Nginx 配置（包括 HTTPS）不会被覆盖。

更新会重启服务端，正在进行的对局和房间会断开，最好挑没人玩的时候。

- 新版服务配置只在 127.0.0.1 监听游戏端口，关闭主机编辑器。正常收到 SIGTERM 或 SIGINT 时，主循环会尝试写入尚未保存的账号改动。强制终止、断电和磁盘故障仍可能丢失数据。
- 更新前备份账号和站点配置。安装脚本先暂存新版，再把换下的程序、网页、共享配置和服务单元放进日志所示的 `/opt/wilderness/release.*` 目录；这不是自动回滚，也不包含账号。安装失败需停止服务并从同一次备份恢复匹配版本，再重新加载服务单元。验证后定期归档旧版本，避免占满磁盘。
- 旧站点保留自己的 Nginx 配置。对照模板手动合并握手频率限制和首页重新验证规则，保留已有 HTTPS 配置，先跑 `nginx -t`。单独执行 `bash deploy/install.sh --check` 只检查安装包，不会安装、启动服务或验证运行环境。

## 日常运维

```bash
journalctl -u wilderness -f          # 实时看服务端日志
sudo systemctl restart wilderness    # 重启服务端（改了 game-config.json 之后）
sudo systemctl status wilderness     # 看是否在运行
```

- **改数值**：改服务器上的 `/opt/wilderness/shared/game-config.json` 后重启服务端只对服务端生效；前端也读这个文件（打包时），所以正规做法是在本机改好再走一遍「更新代码」。
- **日志**：每 60 秒输出一次 `[metrics]`，包含连接、组队房间、总账号、消息、纠正次数、最大逻辑帧迟到毫秒数和累计存档错误。连接数不等于唯一玩家；纠正多也可能是网络抖动。关注 `save_errors_total`、磁盘空间与备份任务错误。
- **备份**：安装后启用 `wilderness-backup.timer`，按服务器时间每天 04:10 备份到 `/opt/wilderness/backups`，校验后保留最近 14 份。快照包含敏感账号信息，不可放进网站根目录。另做异机备份，单独保存 `balance.json` 与站点配置。定时器不会同步远端或自动覆盖当前库。

```bash
sudo systemctl start wilderness-backup.service
sudo journalctl -u wilderness-backup.service -n 20
sudo systemctl list-timers wilderness-backup.timer
# 演练恢复：将 SNAPSHOT 替换成已验证快照的绝对路径。输出必须是新的文件。
sudo -u wilderness python3 /opt/wilderness/bin/backup.py restore \
  "$SNAPSHOT" /opt/wilderness/data/recovered.sqlite3
```

正式恢复必须先停服、保存现库及其伴随文件，并核对恢复库的账号数、登录、余额和背包；未经确认不要替换线上文件。恢复快照会丢失快照之后的改动。

## 排查多人游戏延迟

在大厅和联机对局中，点击右上角的毫秒数查看明细。前台每 2.5 秒在当前 WebSocket 上测一次，保留最近 20 次结果。超时单列，计算中位数和最高值时只用成功的样本。

也可以在项目根目录用 Node.js 22 或更高版本测试已经运行的游戏服。将地址换成实际的游戏连接地址。这个命令不会登录或写入存档。

```sh
node scripts/test-latency.mjs ws://127.0.0.1:3000/ws 10
```

服务端从本批网络事件就绪开始，记录等待读取、拆帧和分发的时间，以及收到探测消息后到准备回复的时间。往返耗时扣掉这两项的余量还包含代理、系统缓冲和客户端调度。近 3 秒最慢逻辑帧单独统计，不要再加进本次往返。实际游戏状态每 50 毫秒更新一次，技能回执可能比探测消息慢。

服务端每分钟在 `[metrics]` 记录探测次数 `latency_probes_60s`、排队峰值 `max_probe_queue_us` 和处理峰值 `max_probe_processing_us`。后两项单位为微秒，峰值可能来自不同消息。结合 `max_tick_lag_ms` 查看主循环是否延迟。

### 按玩家查卡顿

在服务器上查最近一小时的卡顿，替换第二条命令中的玩家名即可筛选。日志使用服务器时间。

```sh
sudo journalctl -u wilderness --since '1 hour ago' --no-pager -o cat | grep -F '[lag] '
sudo journalctl -u wilderness --since '1 hour ago' --no-pager -o cat | grep -F '[lag] ' | grep -F '"username":"示例玩家"'
```

客户端默认开启「战斗设置 → 自动上报卡顿」，可在本机关闭。无需打开 FPS 显示。仅使用已登录的游戏连接，客户端每 30 秒最多发一次。页面隐藏时暂停，战场开场、换关或返回前台先预热 3 秒。断网、队列拥堵、关闭上报或冷却期间的异常可能没有记录。正常运行时不发卡顿日志。

- `fps` 表示连续 3 个约一秒的窗口低于 25 FPS，`stall` 表示两帧间隔至少 500 毫秒。低帧会临时将画布宽高缩放到 65% 并精简特效，点击画质档位可以恢复。关闭上报不影响降档。
- `latency` 表示连续 3 次往返至少 120 毫秒，`timeout` 表示连续两次探测超时。大厅只测连接。没有可用样本时对应数值填 0，超时时的 0 不代表零延迟。
- 对比 `fps`、`worstFrameMs`、`rttMs`、`serverMs`、`tickMaxMs` 与同时间的 `[metrics]`。往返时间还受浏览器繁忙程度影响。依据 `adaptive` 判断是否已触发临时降档，`quality` 和 `reduced` 保留玩家设置。首次降档上报的帧率来自降档前的窗口。

账号、模式、房间和关卡由服务器确定，客户端数值只用于排障。服务端限同账号 25 秒一次，全服 30 秒 60 条。日志写入服务的 journal，按主机日志策略轮转，含游戏账号，勿公开。上报不包含密码、令牌、截图、聊天或硬件标识。

## 只读运营统计

部署版保持 `EDITOR_PORT=0`，不要为查看数据开放主机编辑器。以下命令只读已保存的 SQLite 数据，输出汇总 JSON 后退出，不启动第二个游戏服务，也不包含账号名或令牌。报告需要读取全部账号，请按需执行，不要高频轮询。正在进行的对局可能还有统计未写入磁盘。

```bash
sudo -u wilderness /opt/wilderness/bin/wilderness-server --stats \
  --config /opt/wilderness/shared/game-config.json \
  --data /opt/wilderness/data/accounts.sqlite3
```

`accounts` 是累计账号数，`days` 从今天往前列出七个服务器自然日：

- `newUsers` 是新注册数。`active` 按进入战场或产生战斗事件的账号去重；只登录、只领奖不算参战。
- `clears`、`arena`、`siege` 分别按通关、竞技完赛、攻防完赛的人次统计，不是房间数。`repeat` 是三项合计至少两次的账号数，连续过关也算，不能当作主动再开一局的人数。
- `claimants` 是领取过任务或成就奖励的账号数，不含普通通关奖励。
- RC5 新字段默认补零，升级之前的行为无法追溯。攻防进入 playing 才记 `siegeStarts`（真人开战人次）；`siegeDrops` 为开战后因连接离开导致提前结束的人次，含主动退出，不能当成网络故障率。
- `siegeFirstDone / siegeFirst` 为首次记录攻防开战且该局当日有效完赛的人数比例（含升级后首次开战的老玩家，跨午夜完赛不计入分子）。`siegeAgain / siegeUsers` 为当日有效完赛后再次实际开战的账号数 / 当日有效完赛账号数；按账号去重，非点击数，不限「再来一局」入口。分母为零时不计算比例。
- `duelAttackWin / duelDone` 为纯真人正常结束的对局中攻方胜局占比，含双守局，每房只计一次。单人对人机时用 `soloWin / soloDone`（本人有效完赛，含标准、潮印两种规则）；混合多人加人机的局不纳入两种胜率。未完成或未参战玩家不获得个人完赛奖励。
- 次日参战率 = `nextDay`（该日新注册且次日参战的人数）÷ `newUsers`。无新增时不算比例。今日尚无 `nextDay`，昨日的次日数据还在累计，比较趋势应从前天看起。

## 已知不足

- 登录和注册已按单连接及账号名设置 30 秒窗口，计数只保存在当前进程。新版 Nginx 模板对 WebSocket 握手和并发连接做限流，尚无多实例共享限制。
- SQLite 适用于当前单实例；账号启动时载入内存，磁盘提交仍在主循环。需在目标机器压测长时间运行、存档增长、恢复与弱网。
- 普通战斗的移动有服务端距离和路径校验，仍基于客户端坐标预测，不是完全按输入模拟。不要部署测试夹具二进制。
