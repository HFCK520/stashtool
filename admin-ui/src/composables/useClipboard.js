import { ref } from 'vue'

// localhost/HTTPS 用 Clipboard API；内网 HTTP 自动退回临时 textarea。
export function useClipboard() {
  const copied = ref('')
  let timer = null

  async function copy(text) {
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      const area = document.createElement('textarea')
      area.value = text
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      try { ok = document.execCommand('copy') } catch { ok = false }
      area.remove()
    }
    if (ok) {
      copied.value = text
      clearTimeout(timer)
      timer = setTimeout(() => { copied.value = '' }, 1600)
    }
    return ok
  }

  return { copied, copy }
}
