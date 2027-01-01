import { shallowRef } from 'vue'
import { createRouter, createWebHistory, type RouteLocationNormalized } from 'vue-router'
import { isLoggedIn } from '@/services/auth'
import { watchQuery } from '@/game/siege/pact'
import { inviteQuery } from '@/services/party'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/lobby' },
    {
      path: '/trial',
      name: 'trial',
      component: () => import('@/views/TrialView.vue'),
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
    },
    {
      path: '/lobby',
      name: 'lobby',
      component: () => import('@/views/LobbyView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/game',
      name: 'game',
      component: () => import('@/views/GameView.vue'),
      meta: { requiresAuth: true },
    },
  ],
})

// 强制触屏预览时，保留入口参数，避免登录及创建房间后丢失。
const forceTouch = new URLSearchParams(location.search).get('touch') === '1'
router.beforeEach((to) => {
  if (forceTouch && to.query.touch !== '1') return { path: to.path, query: { ...to.query, touch: '1' }, hash: to.hash }
  if (to.meta.requiresAuth && !isLoggedIn()) {
    return { name: 'login', query: inviteQuery(to.query) ?? watchQuery(to.query) }
  }
  if (to.name === 'login' && isLoggedIn()) {
    return { name: 'lobby', query: inviteQuery(to.query) ?? watchQuery(to.query) }
  }
})

// 在下载异步战场资源时给出反馈；发版后旧页面请求已失效的文件时，允许直接重载目标房间。
export const navigation = shallowRef<{ label: string; retry?: string }>()
let pending: RouteLocationNormalized | undefined
router.beforeEach(to => {
  pending = to
  navigation.value = { label: to.name === 'game' ? '正在准备战场' : to.name === 'trial' ? '正在准备试炼' : '正在加载荒野' }
})
router.afterEach(to => {
  if (to === pending) {
    pending = undefined
    navigation.value = undefined
  }
})
router.onError((_error, to) => {
  if (to !== pending) return
  pending = undefined
  const retry = to.name ? router.resolve({ name: to.name, query: to.query }).href : '/'
  navigation.value = { label: '战场资源未加载完成，请检查网络后重试', retry }
})

export default router
