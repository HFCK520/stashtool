// 断点：照 MP 的 Vuetify 语义（md=960，这里取 1024/640 两档）
//   ≥1024 桌面：侧栏常驻
//   640–1023 平板：汉堡按钮 + 覆盖式侧栏（MP 的 mdAndDown 行为）
//   <640 手机：同上，内容单列
import { computed, onMounted, onUnmounted, ref } from 'vue'

export function useViewport() {
  const width = ref(typeof window === 'undefined' ? 1280 : window.innerWidth)

  function onResize() { width.value = window.innerWidth }

  onMounted(() => {
    window.addEventListener('resize', onResize, { passive: true })
    onResize()
  })
  onUnmounted(() => window.removeEventListener('resize', onResize))

  return {
    width,
    isCompact: computed(() => width.value < 1024),
    isMobile: computed(() => width.value < 640),
  }
}
