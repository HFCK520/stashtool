<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { api } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { store as appStore } from '../store'

defineProps({ embedded: { type: Boolean, default: false } })

const data = ref({ customjs: [], customcss: [] })
const kind = ref('customjs')
const selectedKind = ref('customjs')
const selectedIndex = ref(0)
const query = ref('')
const error = ref('')
const notice = ref('')
const busy = ref(false)
const snapshot = ref('')

const dirty = computed(() => !!snapshot.value && JSON.stringify(data.value) !== snapshot.value)
const entries = computed(() => (data.value[selectedKind.value] || []))
const currentEntry = computed(() => entries.value[selectedIndex.value] || null)
const visibleEntries = computed(() => {
  const q = query.value.trim().toLowerCase()
  return (data.value[kind.value] || [])
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !q || `${item.name} ${item.description}`.toLowerCase().includes(q))
})
const enabledCount = computed(() => [...(data.value.customjs || []), ...(data.value.customcss || [])].filter(item => item.state !== 'off').length)
const totalCount = computed(() => (data.value.customjs || []).length + (data.value.customcss || []).length)

watch(dirty, value => { appStore.formDirty = value }, { immediate: true })
onUnmounted(() => { if (dirty.value) appStore.formDirty = false })

function ensureSelection() {
  if (!(data.value[selectedKind.value] || []).length) selectedKind.value = (data.value.customjs || []).length ? 'customjs' : 'customcss'
  const list = data.value[selectedKind.value] || []
  selectedIndex.value = Math.max(0, Math.min(selectedIndex.value, list.length - 1))
  kind.value = selectedKind.value
}
async function load(confirmDiscard = false) {
  if (confirmDiscard && dirty.value && !window.confirm('重新读取将放弃未保存的修改，确定继续？')) return
  error.value = ''
  notice.value = ''
  busy.value = true
  try {
    data.value = await api.scripts()
    snapshot.value = JSON.stringify(data.value)
    ensureSelection()
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
function selectEntry(entryKind, index) {
  selectedKind.value = entryKind
  selectedIndex.value = index
  kind.value = entryKind
}
function setKind(value) {
  kind.value = value
  query.value = ''
  if ((data.value[value] || []).length) selectEntry(value, 0)
}
function add() {
  const list = data.value[kind.value]
  list.push({ name: `新条目${list.length + 1}`, description: '', state: 'on', content: '', date: '' })
  selectEntry(kind.value, list.length - 1)
  notice.value = '已新增条目，保存后生效'
}
function removeCurrent() {
  const item = currentEntry.value
  if (!item || !window.confirm(`删除「${item.name}」？保存后才会写入磁盘。`)) return
  data.value[selectedKind.value].splice(selectedIndex.value, 1)
  ensureSelection()
}
function discard() {
  if (!snapshot.value) return
  data.value = JSON.parse(snapshot.value)
  ensureSelection()
  notice.value = '已撤销未保存的修改'
  error.value = ''
}
async function save() {
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    data.value = await api.saveScripts(data.value)
    snapshot.value = JSON.stringify(data.value)
    ensureSelection()
    notice.value = '已保存；客户端下次拉取脚本即生效'
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
onMounted(() => load())
</script>

<template>
  <section>
    <header :class="embedded ? 'panel-head' : 'page-head'">
      <div><component :is="embedded ? 'h3' : 'h1'">注入脚本</component><p class="muted">网页端与安卓客户端共用这份 CSS/JS；停用条目不执行。</p></div>
      <div class="actions"><button class="btn" :disabled="busy" @click="add"><AppIcon name="plus" :size="15" />新增条目</button><button class="btn" :disabled="busy" @click="load(true)"><AppIcon name="refresh" :size="15" />重新读取</button><button class="btn primary" :disabled="busy || !dirty" @click="save"><AppIcon name="save" :size="15" />{{ busy ? '保存中…' : '保存全部' }}</button></div>
    </header>

    <p v-if="error" class="banner bad"><AppIcon name="alert-circle" :size="16" />{{ error }}</p>
    <p v-if="notice" class="banner ok"><AppIcon name="check-circle" :size="16" />{{ notice }}</p>

    <div class="card script-layout">
      <aside class="script-list">
        <div class="tabs list-filter"><button :class="['tab', { active: kind === 'customjs' }]" @click="setKind('customjs')">JS {{ (data.customjs || []).length }}</button><button :class="['tab', { active: kind === 'customcss' }]" @click="setKind('customcss')">CSS {{ (data.customcss || []).length }}</button></div>
        <div class="list-search"><AppIcon name="search" :size="15" /><input v-model="query" type="search" placeholder="搜索条目…" aria-label="搜索脚本条目" /></div>
        <button v-for="{ item, index } in visibleEntries" :key="`${kind}-${index}`"
                :class="['script-item', { active: selectedKind === kind && selectedIndex === index }]" @click="selectEntry(kind, index)">
          <span :class="['item-state', { off: item.state === 'off' }]">{{ item.state === 'off' ? '已停用' : '已启用' }}</span>
          <strong>{{ item.name || '未命名条目' }}</strong><small :title="item.description || ''">{{ item.description || (kind === 'customjs' ? 'JavaScript' : 'CSS') }}</small>
        </button>
        <div v-if="!visibleEntries.length" class="empty-state" style="min-height:150px;padding:18px"><AppIcon name="code" :size="25" /><p>{{ query ? '没有匹配的条目' : '还没有条目，点击上方“新增条目”。' }}</p></div>
      </aside>

      <div v-if="currentEntry" class="editor">
        <div class="editor-head"><div><span class="editor-eyebrow">正在编辑</span><h2>{{ currentEntry.name || '未命名条目' }}</h2><p>{{ selectedKind === 'customjs' ? 'JavaScript' : 'CSS' }} · 客户端下次拉取后生效</p></div><label class="switch-row"><span class="switch"><input type="checkbox" :checked="currentEntry.state !== 'off'" @change="currentEntry.state = $event.target.checked ? 'on' : 'off'" /><span class="switch-track" /></span><span class="small muted">{{ currentEntry.state === 'off' ? '已停用' : '已启用' }}</span></label></div>
        <div class="field"><label :for="`script-name-${selectedIndex}`">条目名称</label><input :id="`script-name-${selectedIndex}`" v-model="currentEntry.name" placeholder="条目名" /></div>
        <div class="field"><label :for="`script-desc-${selectedIndex}`">说明</label><input :id="`script-desc-${selectedIndex}`" v-model="currentEntry.description" placeholder="简要说明用途（可选）" /></div>
        <div class="field"><label :for="`script-code-${selectedIndex}`">{{ selectedKind === 'customjs' ? 'JavaScript' : 'CSS' }} 内容</label><textarea :id="`script-code-${selectedIndex}`" v-model="currentEntry.content" class="code-editor" spellcheck="false" wrap="off" :placeholder="selectedKind === 'customjs' ? '// JS 内容' : '/* CSS 内容 */'" /></div>
        <div class="editor-meta"><span class="small muted">共 {{ totalCount }} 个条目 · {{ enabledCount }} 个已启用</span><button class="btn danger" @click="removeCurrent"><AppIcon name="trash" :size="14" />删除条目</button></div>
      </div>
      <div v-else class="empty-state"><AppIcon name="code" :size="32" /><h2>选择一个条目开始编辑</h2><p>也可以新增一段 JavaScript 或 CSS。</p><button class="btn primary" @click="add"><AppIcon name="plus" :size="15" />新增条目</button></div>
    </div>

    <div v-if="dirty" class="savebar"><small class="dirty-hint">注入脚本有未保存的修改</small><div class="actions"><button class="btn quiet" @click="discard">撤销</button><button class="btn primary" :disabled="busy" @click="save"><AppIcon name="save" :size="15" />保存全部</button></div></div>
    <details class="technical-details"><summary>存储与接口信息</summary><p>存储：<code>config/customcssjs.json</code> · 客户端读取：<code>GET /emby/CustomCssJS/Scripts</code><br />插件配置：<code>GET|POST /emby/Plugins/98f76c3d-695f-4082-9220-ad5752e0859d/Configuration</code></p></details>
  </section>
</template>
