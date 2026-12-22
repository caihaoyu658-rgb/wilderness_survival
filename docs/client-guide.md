# 客户端代码导读

客户端在 `client/`，用 Vue 3 做页面、Phaser 3 做游戏画面，TypeScript 编写。这份导读按"从外到内"的顺序讲，重点放在不看说明很难看懂的地方。
整体的数据流和"谁说了算"先看 [架构说明](architecture.md)。

## 目录

```
client/src/
├── main.ts、App.vue        Vue 入口
├── router/index.ts         三个页面的路由；没登录访问大厅/游戏会被送回登录页
├── views/
│   ├── LoginView.vue       登录 / 注册（连服务端拿令牌，写入 sessionStorage）
│   ├── LobbyView.vue       大厅：选模式、队伍、闯关房间（创建 / 加入 / 等待 / 选关）、英雄
│   └── GameView.vue        游戏页：创建 Phaser 游戏 + 所有 HUD（血量、比分、关卡横幅、结算……）
├── components/             图标、头像、森林背景、触屏双摇杆
├── services/
│   ├── auth.ts             登录注册、登录状态（sessionStorage，每个标签页独立，方便本机开两个号测试）
│   └── profile.ts          大厅选择（localStorage，下次打开还在）
├── net/GameClient.ts       WebSocket 连接封装、大厅订阅
└── game/
    ├── index.ts            创建 Phaser.Game
    ├── scenes/MainScene.ts 游戏主场景：几乎所有游戏逻辑都在这里
    ├── input.ts            触屏摇杆的输入状态
    ├── textures.ts         用代码画地块、子弹和金羽箭
    ├── heroes.ts、monsters.ts  用 Canvas 画英雄动作帧和怪物
    ├── roles.ts、teams.ts  职业图标和颜色、队伍颜色
```

`shared/` 里的文件客户端直接 import（`vite.config.ts` 里的 `fs.allow` 允许读这个目录）。

## 页面和状态

- 登录状态放 **sessionStorage**：每个浏览器标签页互相独立，同一台电脑开两个标签页就能用两个账号测试联机。存的是账号名和服务端发的令牌（不存密码），大厅和游戏页的连接都带着令牌。
- 金币、背包、出战栏以服务端为准：大厅连接认证后服务端推送 `account`，商店（`ShopDialog`）和背包（`BagDialog`）只显示它、发送 `buy` / `setLoadout`，不在本地改。
- 大厅的选择放 **localStorage**（`ws_profile`）：关掉浏览器再打开还在。读取时逐项校验（`profile.ts` 的 `loadProfile`），旧版本存下的数据缺字段也不会出错。
- 闯关房间开始后，房间 id 通过地址参数传给游戏页（`/game?party=3`），刷新页面或点"重新连接"会回到同一个房间（游戏里没人 20 秒后房间才删除）。

## 网络层：GameClient

`GameClient.connect(join)` 返回一个 Promise：连上后发送 `join`，收到 `welcome` 就 resolve，收到 `joinFailed` 就 reject（错误类型是 `JoinRejectedError`，游戏页据此显示"无法加入"而不是"连接失败"）。

**容易忽略的一点：消息缓存。** welcome 之后的消息由谁处理，要等 Phaser 场景创建好、调用 `setHandler` 才知道。中间这段时间到达的消息（比如别人的 `playerJoined`）如果直接丢掉，画面上就会少一个人。所以 `handler` 为空时消息先进 `queue`，设置 handler 时再按顺序补发。换关时场景会先 `setHandler(null)` 再重建，也是靠这个队列保证一条消息都不丢。

大厅用的是另一个函数 `connectLobby`：只连接、不加入游戏，服务端会持续推送 `lobby`；断线后 3 秒自动重连。闯关房间的操作（创建、加入、选关、开始）也走这个连接，返回的 `send` 用来发送；收到 `roomStarted` 时大厅页跳到游戏页。断线会退出等待中的房间。

## 技能栏

进游戏时 `welcome.loadout` 里带着出战栏，`MainScene` 把它变成 `actions`（每格记着下次可用的时刻），通过 `onActions` 交给界面上的 `ActionBar` 画冷却遮罩。按 Q / E / F 或点技能栏时，场景先按本地估计开始冷却并发送 `skill` / `useItem`，冲刺像刺客突进一样直接在本地冲出去；服务端回来的 `skillUsed` 再校准冷却，`itemUsed` 带回剩余数量。换关时 `actions` 随 `scene.restart` 的数据一起带到新场景，冷却不会被重置。

## Vue 和 Phaser 的分工

```
GameView.vue（Vue）                          MainScene.ts（Phaser）
  创建游戏 createGame(container, data) ───→  init(data) → create() → 每帧 update()
  HUD：血量、比分、横幅、结算    ←── hooks ──  onSelf、onScores、onCampaign、onBoss、onDeath……
  触屏摇杆 TouchControls        ── VirtualInput 对象（共享的普通对象）──→  每帧读取
                    GameClient（两边共用同一个连接）
```

- **Phaser → Vue**：场景通过 `hooks` 回调通知界面，界面只负责显示。场景里会比较"和上次是否一样"（`lastStatsKey`、`lastPartyKey`、`lastBossKey`），没变化就不调用，避免每帧都触发 Vue 重新渲染。
- **Vue → Phaser**：触屏摇杆把方向写进一个普通对象 `VirtualInput`，场景每帧读它。不需要事件，因为游戏本来就是每帧轮询输入的。
- HUD 都是 DOM 元素，盖在 Phaser 的 canvas 上面。点在 HUD 按钮上的鼠标事件不会传到 canvas，所以点"大厅"按钮不会顺便攻击一下。

## MainScene 的生命周期

Phaser 依次调用 `init(data)` → `create()` → 每帧 `update(time, delta)`。

**最容易踩的坑：`scene.restart` 复用同一个实例。** 闯关换关时（收到 `levelStart`），场景用新地图重建自己。Phaser 会销毁所有画面对象、重新调用 `init` 和 `create`，但**不会**重新创建这个类的实例，所以类字段的初始值（比如 `private remotes = new Map()`）不会再执行一次。上一关的 Map 里还存着已经被销毁的对象，必须在 `init` 里手动全部清空——这就是 `init` 里那一长串重置的原因。以后给场景加新字段时，记得也在 `init` 里重置。

换关的步骤（`changeLevel`）：
1. `client.setHandler(null)`：先停止处理消息，后面的消息进缓存队列。
2. 把 `levelStart` 包装成一个 welcome 结构，调用 `scene.restart(data)`。
3. 新场景的 `create` 里重新 `setHandler`，缓存的消息按顺序补上。

## 输入 → 攻击

```
键盘 WASD / 移动摇杆 ──→ updateMovement ──→ 角色速度；facing（最后一次移动的方向）
鼠标位置 / 攻击摇杆   ──→ updateAim      ──→ aimDir（攻击方向）
按住 1 / 按住左键 / 攻击摇杆推出死区 ──→ tryAttack(aimDir)（冷却由职业配置决定）
轻点攻击摇杆 ──→ autoAttack：找射程内最近的敌人，朝它攻击
```

- **鼠标瞄准**：镜头一直在跟随角色移动，鼠标在屏幕上不动，对应的世界坐标也在变。所以每一帧都要用 `cameras.main.getWorldPoint` 重新把鼠标的屏幕坐标换算成世界坐标，再算方向。
- **还没动过鼠标时**（只用键盘的玩家），攻击方向就是移动方向 `facing`。
- **触屏攻击摇杆**有一个比移动摇杆大的死区（30%）：在死区内松手算"轻点"，推出死区才算"瞄准并连续攻击"。
- **瞄准预览**（`drawAimPreview`）：近战职业在瞄准方向画一个淡淡的扇形，大小和服务端判定用的完全一样（都来自配置文件），玩家能直观看到"够不够得着"。

## 本地先演 vs 等服务端

| 效果 | 什么时候显示 | 原因 |
|---|---|---|
| 自己的近战挥砍、刺客突进 | 按下立刻 | 等一个来回再挥手会觉得"卡"；命中与否仍看服务端 |
| 子弹 | 收到 `bulletFired` 后 | 子弹要和所有人看到的一致；之后各客户端按速度自己推算轨迹，不用服务端每帧发 |
| 扣血、闪白、伤害数字、火花 | 收到 `damaged` / `melee.hits` 后 | 以服务端判定为准 |
| 顿帧、震屏 | 收到自己的 `melee` 且 `hits` 不为空 | 只在真的打中时才有，不会"空挥也震" |
| 被击退 | 收到 `damaged` 里的 `kx, ky` | 自己：在本地推开自己（位置以客户端为准，推完照常上报）；别人和怪物：把插值目标挪过去 |

## 平滑插值

别的玩家和怪物的位置每 50ms 才来一次，直接跳过去画面会一顿一顿的。所以每帧只往目标位置走一部分：

```ts
const t = 1 - Math.exp((-REMOTE_SMOOTHING * delta) / 1000)
x = x + (targetX - x) * t
```

为什么不是固定的"每帧走 20%"？那样在 144 帧的显示器上会比 30 帧的显示器快得多。用 `1 - e^(-k·dt)` 计算比例，不管帧率是多少，"过了 1 秒还剩多少距离"都是同一个值 `e^(-k)`，动作快慢和帧率无关。

## 打击感

- **挥砍**：不是一下出现整个扇形，而是在 110ms 内从一侧"扫"到另一侧，前沿带一道白色刀光（`drawSwing`），然后淡出。
- **顿帧**（`hitStop`）：打中时暂停物理世界 45ms（坦克 75ms），角色停顿一下，打击感明显更强。用 `hitStopUntil` 记录结束时间，在 `update` 里到点恢复；连续打中时取最晚的结束时间，不会提前恢复。
- **火花、闪白、伤害数字**：都是临时创建的图形，用 tween 做完动画后自己销毁。

## 战场画面

- `textures.ts` 生成地块贴图集，每种地块 8 个变体，按格子坐标选取。桥面可通行，水面只能让飞行物通过。
- `heroes.ts` 绘制每位英雄的 12 帧动作。Phaser 按行走距离切帧，出招时播放攻击帧。大厅和商店使用同一张精灵图。
- `monsters.ts` 绘制怪物。

## 常见的坑

1. **场景字段要在 `init` 里重置**（见上文"生命周期"）。
2. **改了协议要两端一起改**：`shared/protocol.ts` 只是类型，C++ 那边是手写的 JSON 读写，不会自动跟着变。
3. **开发时改代码会触发热更新**：Vite 会重新加载被改动的组件，正在进行的游戏会断开重连。这是正常现象。
4. **改了 `game-config.json` 要刷新页面**：数值在打包时读入；服务端也要重启。
5. **触屏控件的事件**：摇杆用 Pointer Events + `setPointerCapture`，手指滑出摇杆范围也能继续收到移动事件；两个摇杆各自记住自己的 `pointerId`，所以可以两只手同时操作。
