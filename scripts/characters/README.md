# 三位剑士

绯月 `ember`、澜音 `tide`、风铃 `kestrel` 各有一幅原创全身立绘和一套单独制作的三维模型。大厅、配装和队伍头像使用 `client/public/characters/<角色>.png`。Phaser 战斗与水晶攻防使用同目录下的 `<角色>-poses.png`，无需在玩家设备上安装 Blender。

在大厅中点剑士立绘，再点「3D 模型」。查看器按需加载 Three.js 和当前角色的 `.glb`，拖动可旋转，聚焦画布后可用左右键转动。点「近看」可以对准角色面部，点「全身」返回。模型加载中或无 WebGL 2 时使用 `<角色>-poster.webp`。

## 在项目根目录运行

使用 Blender 4.3 与 Cycles CPU 渲染。以下命令分别生成透明动作图集、单人模型和全身图、面部特写、三人合影、查看器预览图和交互模型。

```sh
blender -b -t 4 --python-exit-code 1 -P scripts/characters/render.py -- --mode poses --samples 14
blender -b -t 4 --python-exit-code 1 -P scripts/characters/render.py -- --mode studio --samples 24 --out /tmp/swords
blender -b -t 4 --python-exit-code 1 -P scripts/characters/render.py -- --mode detail --samples 21 --out /tmp/swords
blender -b -t 4 --python-exit-code 1 -P scripts/characters/render.py -- --mode lineup --samples 48 --out /tmp/swords
blender -b -t 4 --python-exit-code 1 -P scripts/characters/render.py -- --mode poster --samples 14
blender -b -t 4 --python-exit-code 1 -P scripts/characters/export_glb.py
```

在 `render.py` 中用 `--role tide` 可单独导出澜音，合影模式固定渲染三人。使用 `--out` 指定其他输出目录可保留现有文件。选角用的高清立绘是独立美术素材，渲染脚本仅生成三维场景与动作。

导出脚本 `export_glb.py` 会重新生成三名剑士的待机模型，使用 Blender 自带的 glTF 导出插件，嵌入面部妆容与丝光发束两张纹理，无需外部贴图。

## 模型和帧序

- `face.py` 制作面部曲面、眼睑和耳饰，`complexion.py` 用 Blender 内置的 NumPy 绘制面部纹理。`hair.py` 制作分层发束、发饰和摆动，`body.py` 制作身体、服饰、手持剑和分帧姿势。
- `couture.py` 和 `embroidery.py` 制作衣物、刺绣、扣饰与剑饰。`stage.py` 生成渲染背景。
- `render.py` 组装头部、躯干和镜头。生成的 `.blend` 保存可编辑的待机姿势、材质、灯光和相机。动作由脚本按姿势生成网格，不含骨骼绑定。
- 图集从左向右共 12 帧，每帧 192×192 像素，0–1 待机，2–7 跑动，8–11 挥剑。左右朝向由客户端翻转。角色中心、脚底和血条显示偏移在 `client/src/game/animeHeroes.ts` 中设定。碰撞和攻击判定沿用游戏配置。
