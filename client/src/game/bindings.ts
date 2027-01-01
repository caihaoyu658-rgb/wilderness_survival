import { reactive, watch } from 'vue'

export const BACKSHOT_KEY_INDEX = 2
export const groups = [
  { id: 'battle', title: '常规技能', labels: ['技能 1', '技能 2', '射手 · 回身箭'], defaults: ['Q', 'E', '空格'], reserved: 'WASDF' },
  { id: 'siege', title: '水晶攻防', labels: ['怪物 / 夜巡英雄技能', '法术 1', '法术 2', '法术 3'], defaults: ['Q', 'E', 'R', 'F'], reserved: 'WASDGVCI' },
] as const
export const bindings = reactive<Record<typeof groups[number]['id'], string[]>>({
  battle: [...groups[0].defaults], siege: [...groups[1].defaults],
})
const storageKey = 'wilderness.bindings.v1'

export function choices(group: typeof groups[number], index: number) {
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter(key => !group.reserved.includes(key))
  return group.id === 'battle' && index === BACKSHOT_KEY_INDEX ? ['空格', ...letters] : letters
}

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
  for (const group of groups) {
    const keys = saved[group.id]
    if (!Array.isArray(keys)) continue
    // 旧版只保存了两个出战栏快捷键。
    if (group.id === 'battle' && keys.length === 2) keys.push('空格')
    if (keys.length === group.defaults.length &&
        new Set(keys).size === keys.length && keys.every((key, i) => choices(group, i).includes(key))) {
      bindings[group.id] = keys
    }
  }
} catch { /* 浏览器禁用存储时使用默认键位 */ }

watch(bindings, value => {
  try { localStorage.setItem(storageKey, JSON.stringify(value)) } catch { /* 本次有效 */ }
})
