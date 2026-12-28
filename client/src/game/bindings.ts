import { reactive, watch } from 'vue'

export const groups = [
  { id: 'battle', title: '常规技能', labels: ['技能 1', '技能 2'], defaults: 'QE', reserved: 'WASDF' },
  { id: 'siege', title: '水晶攻防', labels: ['怪物 / 夜巡英雄技能', '法术 1', '法术 2', '法术 3'], defaults: 'QERF', reserved: 'WASDGVCI' },
] as const
export const bindings = reactive({ battle: [...groups[0].defaults], siege: [...groups[1].defaults] })
const storageKey = 'wilderness.bindings.v1'

export function choices(group: typeof groups[number]) {
  return [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter(key => !group.reserved.includes(key))
}

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
  for (const group of groups) {
    const keys = saved[group.id]
    if (Array.isArray(keys) && keys.length === group.defaults.length &&
        new Set(keys).size === keys.length && keys.every(key => choices(group).includes(key))) {
      bindings[group.id] = keys
    }
  }
} catch { /* 浏览器禁用存储时使用默认键位 */ }

watch(bindings, value => {
  try { localStorage.setItem(storageKey, JSON.stringify(value)) } catch { /* 本次有效 */ }
})
