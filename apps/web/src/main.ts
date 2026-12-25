import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { initTheme } from './theme'
import { startVersionRefresh } from './version'
import './style.css'

initTheme()
startVersionRefresh()
createApp(App).use(router).mount('#app')
