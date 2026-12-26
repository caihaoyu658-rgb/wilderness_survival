// 码头沙盘：一个教学步代表半拍动作，不使用联机伤害、账号或战报。
export type LessonStep = 'card'|'place'|'spell'|'aim'|'resolve'|'done'
export function newLesson(attack: boolean) {
  return { attack, step:'card' as LessonStep, wolfX:12, wolfHp:50, crystal:24, beat:0 }
}
type Lesson = ReturnType<typeof newLesson>
export function nextMove(s: Lesson) {
  const unit = s.attack ? '风狼' : '星矢塔'
  const spell = s.attack ? '战鼓' : '冰封'
  switch (s.step) {
    case 'card': return '选中下方的「' + unit + '」'
    case 'place': return s.attack ? '点左侧亮圈，在禁区外召唤风狼。' : '点右侧亮圈，在晨晶附近建塔。'
    case 'spell': return '选中「' + spell + '」，准备在兽群经过的路上施法。'
    case 'aim': return s.attack ? '点桥上的亮圈，战鼓让风狼冲得更快。' : '点桥上的亮圈，减速后星矢塔能多射几箭。'
    case 'resolve': return s.attack ? '风狼自动进攻，观察鼓声范围内的冲刺。' : '星矢塔自动攻击，观察冰封范围内的减速。'
    case 'done': return s.attack ? '晨晶已碎！实战中趁守方采集，从薄弱的一侧突入。' : '防线守住了！实战中靠近资源点采集，及时补塔。'
  }
}
export function lessonInput(s: Lesson, target: 'unit'|'spell'|'ring') {
  if (s.step==='card' && target==='unit') s.step='place'
  else if (s.step==='place' && target==='ring') s.step='spell'
  else if (s.step==='spell' && target==='spell') s.step='aim'
  else if (s.step==='aim' && target==='ring') s.step='resolve'
  else return false
  return true
}
export function lessonTick(s: Lesson) {
  if (s.step!=='resolve') return
  ++s.beat
  const inside = s.wolfX>=24 && s.wolfX<60
  s.wolfX = Math.min(75,s.wolfX+(inside ? (s.attack?8:2) : 5))
  if (!s.attack && s.wolfX>=30 && s.beat%2===0) s.wolfHp=Math.max(0,s.wolfHp-7)
  if (s.wolfX>=75 && s.beat%2===0) s.crystal=Math.max(0,s.crystal-8)
  if (!s.wolfHp || !s.crystal) s.step='done'
}
