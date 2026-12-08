// 主题：light / dark / auto（跟随系统）。写 document.documentElement.dataset.theme
// 令牌层在 style.css 的 :root 与 :root[data-theme="dark"]，组件只吃语义变量。
import { onMounted, onUnmounted, ref, watch } from 'vue'

const STORAGE_KEY = 'stashtool_theme'
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null

export function useTheme() {
  const mode = ref(localStorage.getItem(STORAGE_KEY) || 'auto')
  const resolved = ref('light')

  function apply() {
    const dark = mode.value === 'dark' || (mode.value === 'auto' && !!media && media.matches)
    resolved.value = dark ? 'dark' : 'light'
    document.documentElement.dataset.theme = resolved.value
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', dark ? '#14110e' : '#a08069')
  }

  function toggle() {
    mode.value = mode.value === 'dark' ? 'light' : 'dark'
    localStorage.setItem(STORAGE_KEY, mode.value)
  }

  function onSystemChange() { if (mode.value === 'auto') apply() }

  watch(mode, apply)
  onMounted(() => {
    apply()
    media?.addEventListener?.('change', onSystemChange)
  })
  onUnmounted(() => media?.removeEventListener?.('change', onSystemChange))

  return { mode, resolved, toggle, apply }
}
