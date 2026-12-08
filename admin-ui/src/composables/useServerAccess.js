import { computed, ref } from 'vue'
import { api } from '../api'

const settings = ref(null)
let pending = null

// 管理界面与 Emby 协议面分端口；用当前主机名 + 实际 PORT 生成客户端地址。
export function useServerAccess() {
  async function loadServerAccess(force = false) {
    if (settings.value && !force) return settings.value
    if (!pending) {
      pending = api.settings()
        .then(data => { settings.value = data; return data })
        .finally(() => { pending = null })
    }
    return pending
  }

  const embyOrigin = computed(() => {
    const url = new URL(window.location.origin)
    const port = Number(settings.value?.PORT || 0)
    if (port > 0) url.port = String(port)
    return url.origin
  })
  const webClientUrl = computed(() => `${embyOrigin.value}/web/index.html`)

  return { embyOrigin, webClientUrl, loadServerAccess }
}
