# 架构说明

这份文档讲整个项目是怎么拼起来的：三个部分各管什么、数据怎么流动、谁说了算，以及想加功能时该改哪里。
具体的语法和实现细节见 [客户端导读](client-guide.md) 和 [服务端导读](server-guide.html)。

## 一图看懂

```
 浏览器（每个玩家一个）                               C++ 服务端（一个进程）
┌──────────────────────────────┐              ┌───────────────────────────────────┐
│ Vue 页面：登录 / 大厅 / 游戏 HUD │              │ main.cpp 主循环（单线程）            │
│        │ hooks ↑   ↓ 输入     │   WebSocket   │   ├─ net/  WebSocket 协议          │
│ Phaser 场景：地图、角色、怪物    │ ← JSON 消息 → │   └─ game/ GameServer 调度          │
│        │                     │   (经 Vite     │          ├─ TeamRoom   团队对战      │
│ GameClient：收发消息           │   5173 转发)   │          └─ CampaignRoom × N 闯关房间 │
└──────────────────────────────┘              └───────────────────────────────────┘
              ↑ 打包时读取                                    ↑ 启动时读取
              └────────────── shared/ 两端共用 ───────────────┘
                 protocol.ts   消息格式（类型）
                 map.ts        地图生成（C++ 有逐行对应的版本）
                 game-config.json  角色和怪物的数值
                 rules.ts      模式规则常量（C++ 在 rules.hpp）
```

- 浏览器只连 5173 端口。Vite 开发服务器既提供网页，也把 `/ws` 的 WebSocket 连接原样转发到服务端的 3000 端口，所以局域网里的其他设备不需要直接访问 3000。
- 服务端是单线程的：所有网络事件和游戏逻辑都在 `main.cpp` 的一个循环里依次处理，没有锁，也没有并发问题。

## 三个部分

| 部分 | 负责 | 入口 |
|---|---|---|
| `client/` | 页面、画面、输入；自己的移动和碰撞；把服务端的结果"演"出来 | `src/views/GameView.vue`（游戏页）、`src/game/scenes/MainScene.ts`（游戏画面） |
| `server/` | 连接管理、所有战斗结算、怪物 AI、关卡流程、比分 | `src/main.cpp`（主循环）、`src/game/game_server.cpp`（消息分发） |
| `shared/` | 两端必须一致的东西 | `protocol.ts` 是读懂所有消息的最好起点 |

## 谁说了算

联机游戏最关键的设计决定：每样数据以哪一端为准。

| 数据 | 以谁为准 | 为什么 |
|---|---|---|
| 自己的位置、移动速度、和地形的碰撞 | **客户端** | 按下按键立刻就动，不用等一个来回，手感好。代价：改过的客户端可以穿墙、加速（README 的已知限制） |
| 攻击冷却、是否命中、伤害、倒下、复活 | 服务端 | 不能让客户端自己说"我打中了" |
| 怪物的位置、行为、攻击 | 服务端 | 所有玩家必须看到同样的怪物 |
| 比分、关卡进度、房间成员 | 服务端 | 同上 |
| 账号、金币、钻石、背包、出战栏 | 服务端 | 存在服务端的文件里；购买、奖励都由服务端加减，客户端只显示 |
| 技能冷却、道具数量 | 服务端 | 客户端本地也算一份冷却（立刻显示），以服务端的 `skillUsed` 为准 |
| 动画、特效、震屏、顿帧、伤害数字 | 客户端 | 纯展示，各自演各自的 |

两个"折中"：
- **近战挥砍动画和刺客突进**按下就在本地播放，不等服务端，否则会有一下明显的延迟；但打没打中、扣多少血，只看服务端回来的 `melee.hits` 和 `damaged`。
- **攻击时附带自己的实时位置**（`attack` 消息的 `x, y`）。服务端记录的位置最多晚一次上报（50ms），用上报的位置判定更准；但和服务端记录的位置差超过 80 像素就不采信，防止"隔空出手"。

## 关键流程

### 进入游戏

```
大厅页：连接 /ws（不加入房间）── 服务端立即推送 lobby，之后有订阅者时每 200 ms 检查变化（人数、比分、房间列表）
进入游戏：游戏页重新连接 /ws ──→ join { token, 模式, 英雄, 队伍 或 房间id, actionEpoch? }
                         ←── welcome { 地图参数, 所有玩家, 所有怪物, 比分 或 关卡进度 }
                         ←── （其他人收到）playerJoined
```

服务端在 `GameServer::handleJoin` 里逐项校验（账号登录状态、英雄解锁情况、房间是否已开始、已满或已通关……），不合格回复 `joinFailed`，游戏页显示原因并提供"返回大厅"。

团队对战由 `GameServer::nextTeam()` 分配到首个有空位的场次，每场上限 48 人。新场比分独立，不搬迁进行中的玩家。空闲时只保留首场。网络队列 `net::Outbox` 只替换队尾同类、未写出任何字节的完整大厅或攻防快照；含事件的消息、半帧和可靠消息保持顺序。

### 闯关房间

```
大厅（同一个连接）：createRoom { 名字, 英雄, 房间名 } ──→ 服务端建一个"等待中"的房间，自己是房主
                                                     ←── room { 成员, 房主, 起始关卡, 关卡列表 }（每个成员各收一份，selfId 不同）
其他人：joinRoom { 房间id, … } ──→ 房间里每个人收到新的 room
房主：setRoomLevel { 关卡 } / kickMember { 成员id } ──→ room
房主：startRoom ──→ 服务端创建 CampaignRoom（从选的关卡开始）── 每个成员收到 roomStarted { 房间id }
每个成员：跳到 /game?party=房间id，断开大厅连接，新连接 join { 房间id } ──→ welcome
```

- 等待中的房间只是 `GameServer` 里的一份成员名单（`Party::waiting`），这时还没有 `CampaignRoom`，也没有地图和怪物；成员用连接编号区分。房主就是名单里的第一个人，房主离开后自然由下一个人接替。
- 空房超过 `kRoomEmptyGraceMs`（20 秒）回收。意外断线在此期限内保留席位；`leaveMatch` 立即让出席位。断线记录按真实时间过期，即使队友一直在线也会清理。
- 首位玩家到场才开始开场倒计时。中途全员离开后冻结战斗时钟，下次到场时 `combatTime()` 扣除这段时间，冷却和关卡限时用同一时钟。仍有在线队友时不冻结。
- 同账号带 `resume` 和本人 `welcome` 中的 `resumeKey` 可接替未超时的旧连接；只有原连接仍在时才需要替换，旧连接关闭事件不能再触发退房。客户端只在当前游戏页内存保存凭据。
- 不经过房间、直接 `join`（不带房间 id）会新建一个房间并立即从第 1 关开始，方便测试脚本。

### 账号、商店和出战栏

```
登录页：临时连接 ──→ register / login { 账号, 密码 }
                ←── authResult { ok, 令牌 } ── 浏览器把令牌存进 sessionStorage，断开
大厅页：连接 /ws ──→ auth { 令牌 } ←── account { 金币, 钻石, 背包, 出战栏 }
        商店 ──→ buy { 种类, id, 数量 }       ←── shopResult + account
        背包 ──→ setLoadout { 技能, 道具 }    ←── shopResult + account
游戏页：新连接 ──→ join { 令牌, … }           ←── welcome { …, loadout { 技能和冷却, 道具和数量, 余额 } }
        Q / E ──→ skill { 第几个, 方向 }      ←── skillUsed（所有人）+ 效果（explosion / healed …）
        F ──→ useItem { 瞄准点 }             ←── itemUsed { 剩几个 }（所有人）+ 效果
        击败敌人、完成关卡                    ←── reward { 获得多少, 现在一共多少 }（只发给本人）
```

- `AccountStore::pump` 每秒合并脏账号，无待确认战斗奖励时将 SQLite 不可变快照交给单个后台任务。主线程继续跟踪新修改，失败重新标脏。强制交易与关服保存先等旧快照结束。兼容 JSON 使用临时文件替换。
- 密码存的是"随机盐 + 密码"做 SHA-256、再反复哈希一万次的结果。登录成功发一个随机令牌（每个账号保留最近 8 个），之后的连接都用令牌认证，不再传密码。
- `Player` 持有地址稳定的 `Account*`。奖励及掉落按账号暂存，保存成功才发回执，失败撤回本批余额与掉落并在进程内重试。尾关与整程奖励同时入批；没有跨进程的未提交奖励日志。消耗道具由服务端扣库存并同步 `itemStock`。
- 技能和道具的效果都复用已有的机制：冲击波和炸弹是 `explode`，护盾是 `damagePlayer` 开头的一个时间判断，冲刺只在客户端移动（和刺客的突进一样）。

### 移动

客户端每帧本地计算移动和碰撞，位置有变化时最多每 50ms 发一次 `move`。服务端只更新坐标（限制在地图内），每 50ms 把所有移动过的玩家和怪物打包成一条 `positions` 广播。其他客户端收到后不是直接跳过去，而是平滑插值（见客户端导读）。

### 射击（射手）

```
客户端：按住攻击 → 冷却到了 → attack { 方向, 自己的位置 }
服务端：检查冷却 → 生成子弹 → 广播 bulletFired { 位置, 速度 }
各客户端：按速度自己推算子弹的飞行轨迹（不需要服务端每帧发子弹位置）
服务端每帧：子弹分段前进（防止一帧跨过目标）→ 打中就广播 damaged、bulletRemoved
```

### 近战（坦克、刺客）

```
客户端：按住攻击 → 冷却到了 → 发送 attack，同时立刻播放挥砍动画（刺客还会向前突进）
服务端：取出手位置（刺客按突进距离前移）→ 找出扇形里所有敌人（身体和扇形重叠就算）
        → 广播 melee { 出手位置, 方向, 范围, 命中列表 } → 逐个 damaged（附带击退位移）
各客户端：别人的挥砍按 melee 播放；命中的目标冒火花；自己打中了就顿帧 + 震屏
        被击退：怪物由服务端推开；玩家由被打中的那个客户端自己推开（位置以客户端为准）
```

### 闯关换关

```
服务端（CampaignRoom 状态机）：开场倒计时 → 刷一波 → 清完 → 间隔 → 下一波 … → 关卡完成
     → startLevel：换地图、全员满血回中心、epoch + 1 → 广播 levelStart { epoch, 新地图, 玩家 }
客户端：收到 levelStart → 暂停处理消息 → 用新数据重建整个 Phaser 场景 → 之后的 move 都带上新的 epoch
```

**为什么需要 epoch**：客户端收到 `levelStart` 之前发出的 `move` 还是旧地图上的坐标，会在服务端换完地图之后才到达。如果照单全收，玩家在新地图上会被"传送"到旧坐标（可能正好在树里）。所以每一关有一个编号，新版闯关客户端声明 `actionEpoch` 后，移动、普攻、技能和道具都必须带上编号；缺失或对不上直接丢弃。

全队同时倒下时进入"失败"阶段，倒计时后用同样的流程重开本关。

### 闯关中的倒下、救援和复活

```
玩家生命值归零 → playerKilled { respawnMs = 8 秒 + 2 秒 ×（房间人数 - 1）}，服务端记下倒下的时刻和位置
每一帧（服务端）：
  · 房间人数变了 → 复活时刻 = 倒下时刻 + 新的复活时间 → respawnTimer { 剩余毫秒 }（客户端更新倒计时）
  · 有活着的队友站在倒下的位置 48 像素内 → 救援进度增加（没人时以两倍速度回落）→ 每变化 10% 发一次 rescue
  · 救援进度满 2 秒 → 原地站起、回一半生命值 → playerRespawned { by: 救援者 }
  · 复活时刻到了 → 在随机一名活着的队友身边满血复活 → playerRespawned
```

倒下的玩家上报的位置会被服务端忽略，所以服务端记录的位置一直是倒下的地方，不需要另外保存。

### 怪物的索敌

怪物刷出来时是"游荡"状态，在出生点两格内慢慢走动。满足任一条件就转为追击，之后不会再回到游荡：
玩家进入 320 像素（`kMonsterAggroRange`）内；挨了打；附近 160 像素内的同伴发现了玩家（一传一，一群怪会接连被惊动）；这一波已经开始 15 秒。
转为追击时广播 `monsterAlert`，客户端在它头顶冒感叹号。

手机上的镜头缩放就是按这个距离算的（`MainScene.updateZoom`）：屏幕短边的一半要能装下 320 像素，最多缩小到 0.55 倍。

### 特色关卡

每关可以有一个 `LevelFeature`（`levels.cpp`），随 `campaign.feature` 发给客户端：

- **迷雾（fog）**：服务端没有任何区别，全在客户端。`MainScene.drawFog` 每帧在一张缩小到 1/4 的画布上铺满黑色，再用 `destination-out` 在自己和每个活着的队友身边挖掉一个边缘渐隐的圆，然后放大盖在画面上。这只是"看不见"，怪物的数据照样会发给客户端。
- **陨石雨（meteors）**：服务端定时挑一名活着的玩家，在他附近随机一点广播 `telegraph { id: "meteor" }`，1.5 秒后在那里 `explode`。攻击者的阵营是 `Faction::Nature`，和玩家、怪物都不同，所以两边都会被砸到。
- **守护水晶（defend）**：`CampaignRoom` 多了一个 `Crystal`，以及一张以水晶为终点的距离场（地图不变，每关算一次）。怪物每帧用 `chooseTarget` 选目标：玩家在身边 90 像素内就打玩家，否则冲向水晶。打水晶的伤害有三条路：近战怪够得着时直接扣血；怪物的子弹经 `Room::hitObjective` 判定撞上水晶；爆炸经 `Room::onExplosion` 判定炸到水晶。这两个是 `Room` 的虚函数，默认什么都不做，只有 `CampaignRoom` 重写，所以基类的子弹和爆炸代码不需要知道水晶的存在。水晶的生命值随 `campaign.objective` 发给客户端。

- **毒圈（shrink）**：服务端记着圈心、这次从多大缩到多大、缩小的起止时刻，每秒给圈外的玩家扣血（攻击者 id 是 `zone`，客户端显示"毒雾"）。`campaign.zone` 只在每波开始缩圈时变化，客户端拿到后自己按时间插值画圈，不用每帧同步。
- **坚守（survive）**：这一关的战斗阶段带倒计时（`surviveMs`），`campaign.phaseMs` 在战斗中也有效；`updateSurvive` 按间隔从权重表里随机刷怪，时间到了剩下的怪直接消失、过关。
- **寻宝（treasure）**：金币和爱心是同一种掉落物（`Pickup.coin` 区分），谁碰到都能捡，捡到调用 `reward` 把金币直接加到账号上。
- **精英（elite）**：刷怪时给普通怪打上 `elite` 标记、生命值翻倍；`speedOf` 乘上速度倍率，`killMonster` 的金币翻倍。
- **炸药桶（barrels）**：桶不挡路，但能被打中：子弹经 `hitObjective`、挥砍经 `onMelee`、爆炸经 `onExplosion` 判定。引爆时用"引爆者"的身份调用 `explode`，所以玩家引爆的只伤怪物、怪物打爆的只伤玩家。连环爆炸靠 `onExplosion` 递归：先把桶从列表里删掉再炸，就不会重复引爆自己。

技能和道具里也有两个新机制：**减速**（冰霜新星）给怪物记 `slowUntil`，在 `speedOf` 里生效；被减速的玩家由服务端广播 `slowed`，他自己的客户端放慢移动。**地雷**放在 `Room` 基类里（两种模式都能用），每帧检查有没有敌人踩到。

另外 `WorldConfig.theme` 决定地块配色（`textures.ts` 给每个主题生成一张 tileset），新怪物幽灵的 `phasing` 让它移动时不做地形碰撞（`stepToward`、`separateMonsters`、`pushMonster` 都只限制在地图范围内）。

## 两端必须保持一致的东西

| 内容 | 位置 | 怎么保证一致 |
|---|---|---|
| 消息格式 | `shared/protocol.ts` ↔ C++ 里手写的 JSON 读写 | 手动同步；改协议后两端都要改 |
| 地图生成 | `shared/map.ts` ↔ `server/src/game/map.cpp` | 逐行对应的移植。同一个种子必须生成逐格相同的地图，否则会出现"客户端看见子弹打中树，服务端认为没挡住"。因此随机数生成器是手写的，浮点只用 `sqrt`，编译时禁止 FMA，种子只用 ASCII 字符（详见服务端导读 9.6 节） |
| 角色和怪物数值 | `shared/game-config.json` | **自动一致**：两端读同一个文件 |
| 模式规则（复活时间、救援、索敌范围、房间人数上限、陨石的 id 等） | `shared/rules.ts` ↔ `server/src/game/rules.hpp` | 手动同步 |

## 配置文件的流向

```
shared/game-config.json
   ├── 客户端：shared/config.ts 用 import 引入（Vite 打包时读取）→ rules.ts 导出 ROLE_STATS 等 → 移速、冷却、瞄准预览、大厅显示
   └── 服务端：main.cpp 启动时找到文件 → config.cpp 解析并逐项校验 → gameConfig() / roleConfig() / monsterConfig()
```

- 服务端默认在 exe 所在目录的 `../../shared/` 找配置文件，也可以用 `--config <路径>` 指定。
- 配置有错（缺字段、类型不对、超出范围、JSON 语法错误）时服务端拒绝启动，并指出是哪个字段，比如 `roles.tank.maxHp 应在 1 到 1000 之间`。
- 改完配置：重启服务端，刷新浏览器。

字段说明见 [game-config.md](game-config.md)。

## 改什么去哪里

**调整职业或怪物的数值**：只改 `shared/game-config.json`。

**加一个职业**（法师就是这样加进来的）：
1. `shared/protocol.ts`：`Role` 类型加上新职业的键名。
2. `shared/game-config.json`：`roles` 里加一项（要在商店卖就加上 `special` 和 `price`）。
3. 服务端：`rules.hpp` 的 `Role` 枚举加一项；`config.cpp` 的 `kRoleKeys` 和 `GameConfig::roles` 数组长度（两者长度不一致时编译报错）。
4. 客户端：`game/roles.ts` 的 `ROLES`（图标、颜色）；`textures.ts` 画职业徽章。

**加一个技能或道具**：`protocol.ts` 的 `SkillId` / `ItemId`；`game-config.json` 的 `skills` / `items`；服务端 `rules.hpp` 的枚举、`config.cpp` 的键名表和 `readSkill` / `readItem`（读它需要的字段），效果写在 `Room::useSkill` / `Room::useItem` 的 `switch` 里；客户端 `game/shop.ts` 加图标颜色，需要特效就在 `MainScene.onSkillUsed` / `onItemUsed` 里画。
5. 如果是新的攻击方式，还要改 `Room::attack`。法师的法球是在射击的基础上加了 `blastRadius`：子弹结束时调用 `Room::explode`，所以只改了 `fireBullet` 和 `stepBullets`。

**加一种怪物**：
1. `protocol.ts` 的 `MonsterType`；`game-config.json` 的 `monsters`。
2. 服务端：`rules.hpp` 的 `MonsterType` 枚举、`config.cpp` 的 `kMonsterKeys` 和数组长度，然后在 `levels.cpp` 里用它。
3. 客户端：`game/monsters.ts` 里画出它的样子、加一个颜色。
4. 行为在 `CampaignRoom::updateMonster`：现有的近战 / 远程 / 弹幕 / 自爆 / 召唤五种能力都是配置驱动的，组合它们不需要改代码。

**加一关**：只改 `server/src/game/levels.cpp`，追加一个 `LevelDef`（名字、描述、地图尺寸和种子、各波怪物）。种子只能用英文字符。前端会自动显示"第 x/9 关"。

**加一种消息**：
1. `protocol.ts` 的 `ClientMessage` 或 `ServerMessage` 加一个类型。
2. 客户端发送：`GameClient.send`；客户端接收：`MainScene.onServerMessage` 的 `switch`。
3. 服务端接收：`GameServer::onMessage`；服务端发送：用 `json::Writer` 拼好后 `broadcast` 或 `send_`。

**加一种游戏模式**：写一个新的 `Room` 子类，实现 `placeNewPlayer`、`respawnPoint`、`onPlayerDown`、`writeWelcomeExtras`、`label` 这几个虚函数，然后在 `GameServer::handleJoin` 里分配到它（参考 `TeamRoom`，只有 60 行）。

## 验证手段

- `server/build/wilderness-server.exe --dump-map <种子> <宽> <高>` 打印服务端生成的地图，可以和 `shared/map.ts` 的输出逐格比对。
- 浏览器开发者工具 → Network → WS → Messages：能看到所有收发的消息。
- 浏览器控制台里可以直接 `new WebSocket('ws://localhost:3000/ws')` 和服务端对话（服务端导读第 11 章有例子）。
