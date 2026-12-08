<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { api } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { store as appStore } from '../store'

defineProps({ embedded: { type: Boolean, default: false } })
const BUILTIN = ['avdb']
const rows = ref([])
const selectedIndex = ref(0)
const query = ref('')
const error = ref('')
const notice = ref('')
const busy = ref(false)
const snapshot = ref('')

const current = computed(() => rows.value[selectedIndex.value] || null)
const dirty = computed(() => !!snapshot.value && JSON.stringify(rows.value) !== snapshot.value)
const visibleRows = computed(() => {
  const q = query.value.trim().toLowerCase()
  return rows.value.map((row, index) => ({ row, index })).filter(({ row }) =>
    !q || `${row.id} ${row.name} ${row.base} ${row.note}`.toLowerCase().includes(q))
})
watch(dirty, value => { appStore.formDirty = value }, { immediate: true })
onUnmounted(() => { if (dirty.value) appStore.formDirty = false })

function ensureSelection() { selectedIndex.value = Math.max(0, Math.min(selectedIndex.value, rows.value.length - 1)) }
async function load(confirmDiscard = false) {
  if (confirmDiscard && dirty.value && !window.confirm('重新读取将放弃未保存的修改，确定继续？')) return
  error.value = ''
  notice.value = ''
  busy.value = true
  try {
    const data = await api.bridges()
    rows.value = (data.bridges || []).map(row => ({ ...row }))
    snapshot.value = JSON.stringify(rows.value)
    ensureSelection()
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
function add() {
  let n = rows.value.length + 1
  let id = `bridge${n}`
  while (rows.value.some(row => row.id === id)) { n += 1; id = `bridge${n}` }
  rows.value.push({ id, name: '', base: '', key: '', enabled: true, note: '', isNew: true })
  selectedIndex.value = rows.value.length - 1
  query.value = ''
}
function removeCurrent() {
  const row = current.value
  if (!row || !window.confirm(`删除数据桥「${row.name || row.id}」？保存后才会写入磁盘。`)) return
  rows.value.splice(selectedIndex.value, 1)
  ensureSelection()
}
function discard() {
  if (!snapshot.value) return
  rows.value = JSON.parse(snapshot.value)
  ensureSelection()
  notice.value = '已撤销未保存的修改'
}
async function save() {
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const payload = rows.value.map(({ isNew, ...rest }) => rest)
    const data = await api.saveBridges({ bridges: payload })
    rows.value = data.bridges || []
    snapshot.value = JSON.stringify(rows.value)
    ensureSelection()
    notice.value = '已保存，立即生效（相关缓存按各自 TTL 过期）'
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
onMounted(() => load())
</script>

<template>
  <section>
    <header :class="embedded ? 'panel-head' : 'page-head'">
      <div><component :is="embedded ? 'h3' : 'h1'">数据桥</component><p class="muted">接口地址、密钥和启停统一在这里管理，保存即生效，无需环境变量。</p></div>
      <div class="actions"><button class="btn" :disabled="busy" @click="add"><AppIcon name="plus" :size="15" />新增数据桥</button><button class="btn" :disabled="busy" @click="load(true)"><AppIcon name="refresh" :size="15" />重新读取</button><button class="btn primary" :disabled="busy || !dirty" @click="save"><AppIcon name="save" :size="15" />{{ busy ? '保存中…' : '保存全部' }}</button></div>
    </header>
    <p v-if="error" class="banner bad"><AppIcon name="alert-circle" :size="16" />{{ error }}</p>
    <p v-if="notice" class="banner ok"><AppIcon name="check-circle" :size="16" />{{ notice }}</p>

    <div class="card bridge-layout">
      <aside class="bridge-list">
        <div class="list-search"><AppIcon name="search" :size="15" /><input v-model="query" type="search" placeholder="搜索名称、地址或标识…" aria-label="搜索数据桥" /></div>
        <button v-for="{ row, index } in visibleRows" :key="`${row.id}-${index}`" :class="['bridge-list-item', { active: selectedIndex === index }]" @click="selectedIndex = index">
          <span :class="['item-state', { off: !row.enabled }]">{{ row.enabled ? '已启用' : '已停用' }}</span><strong>{{ row.name || row.id || '未命名数据桥' }}</strong><small :title="row.base || ''">{{ row.base || '尚未配置接口地址' }}</small>
        </button>
        <div v-if="!visibleRows.length" class="empty-state" style="min-height:160px;padding:18px"><AppIcon name="link" :size="25" /><p>{{ query ? '没有匹配的数据桥' : '还没有数据桥，点击上方新增。' }}</p></div>
      </aside>

      <div v-if="current" class="bridge-editor">
        <div class="editor-head"><div><span class="editor-eyebrow">正在编辑</span><h2>{{ current.name || current.id || '未命名数据桥' }}</h2><p>{{ BUILTIN.includes(current.id) ? '内置数据桥' : '自定义数据桥' }} · 密钥不会下发到客户端</p></div><label class="switch-row"><span class="switch"><input v-model="current.enabled" type="checkbox" /><span class="switch-track" /></span><span class="small muted">{{ current.enabled ? '已启用' : '已停用' }}</span></label></div>
        <div class="form-grid">
          <div class="field"><label for="bridge-id">唯一标识</label><input id="bridge-id" v-model="current.id" :disabled="BUILTIN.includes(current.id)" placeholder="唯一标识" /><small v-if="BUILTIN.includes(current.id)">内置标识不可修改</small></div>
          <div class="field"><label for="bridge-name">显示名称</label><input id="bridge-name" v-model="current.name" placeholder="例如：AVDB" /></div>
          <div class="field wide"><label for="bridge-base">接口地址</label><input id="bridge-base" v-model="current.base" type="url" placeholder="https://…" spellcheck="false" /></div>
          <div class="field wide"><label for="bridge-key">访问密钥</label><input id="bridge-key" v-model="current.key" type="password" placeholder="留空 = 未配置；掩码保持不变表示不修改" autocomplete="new-password" /></div>
          <div class="field wide"><label for="bridge-note">备注</label><input id="bridge-note" v-model="current.note" placeholder="用途说明（可选）" /></div>
        </div>
        <div class="editor-meta"><span class="small muted">停用等于临时置空，不会删除配置。</span><button class="btn danger" @click="removeCurrent"><AppIcon name="trash" :size="14" />删除数据桥</button></div>
      </div>
      <div v-else class="empty-state"><AppIcon name="link" :size="32" /><h2>选择一个数据桥开始编辑</h2><p>内置 AVDB 可直接配置，也可以添加其他数据源。</p><button class="btn primary" @click="add"><AppIcon name="plus" :size="15" />新增数据桥</button></div>
    </div>

    <div v-if="dirty" class="savebar"><small class="dirty-hint">数据桥有未保存的修改</small><div class="actions"><button class="btn quiet" @click="discard">撤销</button><button class="btn primary" :disabled="busy" @click="save"><AppIcon name="save" :size="15" />保存全部</button></div></div>
    <details class="technical-details"><summary>存储与生效方式</summary><p>内置和自定义条目统一保存在 <code>config/bridges.json</code>，保存后立即生效，不用修改环境变量或重启。旧版本的连接参数只会在首次使用时自动导入一次；此后以本页为准，清空字段或停用条目不会再被旧配置覆盖。配置备份与恢复也包含数据桥。</p></details>
  </section>
</template>
