import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

createApp(App).mount('#app')

// PWA：静态资源离线可用，接口不缓存（策略见 public/sw.js）
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' })
      .catch(err => console.warn('[stashtool] service worker 注册失败：', err))
  })
}
