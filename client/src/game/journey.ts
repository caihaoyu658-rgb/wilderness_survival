import type { JourneyGoal, JourneyState } from '../../../shared/protocol'

export function available(goal: JourneyGoal) {
  return !goal.claimed && goal.target > 0 && goal.progress >= goal.target
}

export function readyCount(state?: JourneyState) {
  return state?.goals.filter(available).length ?? 0
}

export function rewardText(reward: { gold: number; diamonds: number }) {
  return [reward.gold ? reward.gold + ' 金币' : '', reward.diamonds ? reward.diamonds + ' 钻石' : '']
    .filter(Boolean).join(' · ')
}
