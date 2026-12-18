import { createRouter, createWebHistory } from 'vue-router'
import { TOKEN_KEY } from './api'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('./pages/Login.vue') },
    {
      path: '/',
      component: () => import('./layout/MainLayout.vue'),
      children: [
        { path: '', redirect: '/containers' },
        { path: 'containers', name: 'containers', component: () => import('./pages/Containers.vue'), meta: { title: '容器管理' } },
        { path: 'images', name: 'images', component: () => import('./pages/Images.vue'), meta: { title: '镜像管理' } },
        { path: 'settings', name: 'settings', component: () => import('./pages/Settings.vue'), meta: { title: '设置' } },
      ],
    },
  ],
})

router.beforeEach((to) => {
  const hasToken = Boolean(localStorage.getItem(TOKEN_KEY))
  if (!hasToken && to.path !== '/login') return '/login'
  if (hasToken && to.path === '/login') return '/containers'
})
