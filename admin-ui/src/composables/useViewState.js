// 页面现场恢复（照 MP 的 plugins/stateRestore.ts）：sessionStorage + 1 小时过期
// 存：当前页面、设置分组、滚动位置。刷新/切后台回来不掉回仪表盘。
const KEY = 'stashtool_view_state'
const TTL = 60 * 60 * 1000

export function saveViewState(state) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...state, ts: Date.now() }))
  } catch { /* 隐私模式忽略 */ }
}

export function loadViewState() {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const state = JSON.parse(raw)
    if (!state || Date.now() - state.ts > TTL) {
      sessionStorage.removeItem(KEY)
      return null
    }
    return state
  } catch {
    return null
  }
}

export function clearViewState() {
  try { sessionStorage.removeItem(KEY) } catch { /* ignore */ }
}

// 滚动位置：离开/隐藏时存，进入时恢复
export function bindScrollRestore(getScrollEl) {
  let raf = 0
  function save() {
    const el = getScrollEl()
    const top = el && el !== window ? el.scrollTop : window.scrollY
    saveViewState({ ...(loadViewState() || {}), scrollY: Math.round(top || 0) })
  }
  function onScroll() {
    if (raf) return
    raf = requestAnimationFrame(() => { raf = 0; save() })
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('pagehide', save)
  document.addEventListener('visibilitychange', () => { if (document.hidden) save() })
  return () => {
    window.removeEventListener('scroll', onScroll)
    window.removeEventListener('pagehide', save)
  }
}
