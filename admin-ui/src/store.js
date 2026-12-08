// 应用状态（照 MP 的 Pinia store 思路，这里用一个 reactive 单例）。
// 页面直接 import，不再靠 App.vue 逐层 props/emit 穿透。
import { reactive } from 'vue'
import { api } from './api'

export const store = reactive({
  status: null,
  schema: { groups: [], fields: [] },
  loading: false,
  error: '',
  needsToken: false,
  formDirty: false,     // 设置表单有未保存改动（路由拦截用）
})

function onError(e) {
  if (e.status === 401) {
    store.needsToken = true
    store.error = '需要管理 Token（与 ACCESS_TOKEN 相同）'
  } else {
    store.error = e.message
  }
}

export async function loadStatus() {
  try {
    store.status = await api.status()
    store.needsToken = false
  } catch (e) {
    onError(e)
  }
}

export async function loadSchema() {
  try {
    store.schema = await api.schema()
  } catch (e) {
    onError(e)
  }
}

export async function loadAll() {
  store.loading = true
  store.error = ''
  try {
    await loadStatus()
    if (!store.needsToken) await loadSchema()
  } finally {
    store.loading = false
  }
}

export function saveToken(value) {
  localStorage.setItem('stashtool_token', String(value || '').trim())
  return loadAll()
}

// 设置表单读写用：按分组取字段
export function fieldsOf(group) {
  return (store.schema.fields || []).filter(f => f.group === group)
}

export function groupsOf() {
  return store.schema.groups || []
}
