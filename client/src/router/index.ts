import { createRouter, createWebHistory } from 'vue-router'
import { isLoggedIn } from '@/services/auth'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/lobby' },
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
    return { name: 'login' }
  }
  if (to.name === 'login' && isLoggedIn()) {
    return { name: 'lobby' }
  }
})

export default router
