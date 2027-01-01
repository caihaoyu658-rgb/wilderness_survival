// 与服务端 bossLevels() 顺序一致。关卡编号也是专属装备的来源编号。
export const FIRST_ZODIAC = 5
export const ZODIAC = [
  { name: '子鼠 · 夜行', color: '#a8a1ff', skill: '百穴夜行', tip: '把洞口引向场边，避开分叉紫穴，优先击杀钻出的幽灵。' },
  { name: '丑牛 · 撼岳', color: '#ffb66e', skill: '撼岳冲锋', tip: '横向走出冲锋路线，别在牛角前直线逃跑。后半场还要避开落点震击。' },
  { name: '寅虎 · 裂风', color: '#ff915e', skill: '裂风虎爪', tip: '站到三道爪痕的缝隙里，第二爪会换方向，留一段位移。' },
  { name: '卯兔 · 追月', color: '#ffacce', skill: '追月连跃', tip: '沿场边引开追跳，落点锁定就转向。残血时连续起跳，别急着折返。' },
  { name: '辰龙 · 天雷', color: '#63ddff', skill: '九霄落雷', tip: '和队友分开引雷，离开雷圈后斜走，避开从落雷处迸出的十字电光。' },
  { name: '巳蛇 · 蚀骨', color: '#7cebb1', skill: '蚀骨蛇阵', tip: '横穿蛇阵避开连珠毒圈。毒环翻转后，刚才的圆心可以落脚。' },
  { name: '午马 · 奔焰', color: '#ff836e', skill: '烈焰奔袭', tip: '沿火道的缝隙移动。末段横纵交替，穿过第一排后及时转向。' },
  { name: '未羊 · 灵祷', color: '#ffe394', skill: '灵祷回响', tip: '进环心或退到外沿避震。尽快清掉幽灵，阻止首领献祭回血。' },
  { name: '申猴 · 千影', color: '#ffbf5f', skill: '千影分身', tip: '离开夹击线再输出，优先清分身，给下一轮闪避留出空地。' },
  { name: '酉鸡 · 破晓', color: '#ff99ba', skill: '破晓金翎', tip: '拉开距离，在羽刃间隙穿行。后期第二轮会错开角度，及时换位。' },
  { name: '戌狗 · 冥猎', color: '#8dbdff', skill: '冥犬追魂', tip: '被盯上就引开追猎，持续移动躲开锁圈。队友趁机击杀幽灵。' },
  { name: '亥猪 · 崩山', color: '#f6af9f', skill: '崩山重踏', tip: '先撤出地裂中心，看到空心震环就折返回去，抢到近身输出机会。' },
].map((z, i) => ({ ...z, stage: i + FIRST_ZODIAC, animal: z.name.slice(0, 2), tint: parseInt(z.color.slice(1), 16) }))

export function zodiacAt(stage: number) {
  return ZODIAC[stage - FIRST_ZODIAC]
}
