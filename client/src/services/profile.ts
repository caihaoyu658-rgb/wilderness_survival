/**
 * 玩家在大厅中的选择（模式、队伍、英雄），保存在浏览器本地，下次打开时恢复。
 * 只是个人偏好，读写失败（如隐私模式）时使用默认值即可。
 */
import type { GameMode, Role, TeamChoice } from '../../../shared/protocol'
import { DEFAULT_ROLE, isRole } from '@/game/roles'

export interface Profile {
  mode: GameMode
  arenaSize?: 2 | 3 | 4
  /** 团队对战选择的队伍 */
  team: TeamChoice
  role: Role
}

const STORAGE_KEY = 'ws_profile'

function defaultProfile(): Profile {
  return { mode: 'siege', team: 'auto', role: DEFAULT_ROLE }
}

export function loadProfile(): Profile {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Profile> | null
    if (!raw) return defaultProfile()
    // 逐项校验，旧版本保存的数据（没有职业字段）也能正常读取
    return {
      mode: raw.mode === 'boss' || raw.mode === 'arena' || raw.mode === 'campaign' || raw.mode === 'siege' ? raw.mode : 'team',
      team: raw.team === 'red' || raw.team === 'blue' ? raw.team : 'auto',
      arenaSize: raw.arenaSize === 4 || raw.arenaSize === 3 ? raw.arenaSize : 2,
      role: isRole(raw.role) ? raw.role : DEFAULT_ROLE,
    }
  } catch {
    return defaultProfile()
  }
}

export function saveProfile(profile: Profile): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(profile))
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile))
  } catch {
    // 存储不可用时忽略，本次会话仍按内存中的选择进行
  }
}
