import type { Team } from '../../../shared/protocol'

/** 队伍主色（光圈、比分等） */
export const TEAM_COLORS: Record<Team, number> = { red: 0xe5604f, blue: 0x4f8fe5, gold: 0xffcc51 }
export const TEAM_CSS: Record<Team, string> = { red: '#e5604f', blue: '#4f8fe5', gold: '#ffcc51' }
/** 名字标签用的浅色，在草地上更易读 */
export const TEAM_LABEL_COLORS: Record<Team, string> = { red: '#ffb8ab', blue: '#b0d0ff', gold: '#ffdf92' }
/** 子弹颜色（作为 tint，偏亮） */
export const BULLET_COLORS: Record<Team, number> = { red: 0xff9a85, blue: 0x8cc0ff, gold: 0xffe567 }
export const TEAM_NAMES: Record<Team, string> = { red: '红队', blue: '蓝队', gold: '金队' }

/** 闯关模式：所有玩家同属一队，用绿色表示友军 */
export const ALLY_COLOR = 0x6fcf8f
export const ALLY_CSS = '#6fcf8f'
export const ALLY_LABEL_COLOR = '#c4f0c9'
export const ALLY_BULLET_COLOR = 0xffd27a
/** 怪物发射的子弹 */
export const ENEMY_BULLET_COLOR = 0xc77dff
/** 怪物挥爪 / 重击的特效颜色 */
export const ENEMY_SWING_COLOR = 0xff6b5b
