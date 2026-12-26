import type { Role } from '../../../shared/protocol'

export const SWORD_HEROES = ['ember', 'tide', 'kestrel'] as const
export type SwordHero = typeof SWORD_HEROES[number]

export function isSwordHero(id: string): id is SwordHero {
  return SWORD_HEROES.some(role => role === id)
}

export function portraitUrl(role: SwordHero) {
  return '/characters/' + role + '.png'
}

export function poseUrl(role: SwordHero) {
  return '/characters/' + role + '-poses.png'
}

// 脸部中心在全身图中的百分比。头像、大厅横幅和选人卡使用不同的缩放，共用同一组对焦点。
export const faceFocus: Record<SwordHero, [number, number]> = {
  ember: [52, 10.7],
  tide: [49, 8.3],
  kestrel: [51, 9],
}

export function portraitStyle(role: SwordHero) {
  const [x, y] = faceFocus[role]
  return { '--face-x': x + '%', '--face-y': y + '%' }
}

// 图集四周为武器留了透明边距。缩放只改变画面，移动和受击仍以原坐标为准。
export const SWORD_SIZE = 104
export const SWORD_FEET = .85
export function barOffset(role: Role) {
  return isSwordHero(role) ? 60 : 27
}
