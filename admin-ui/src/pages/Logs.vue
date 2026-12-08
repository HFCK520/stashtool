<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { api } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { useClipboard } from '../composables/useClipboard'

const lines = ref([])
const path = ref('')
const loading = ref(false)
const level = ref('300')
const query = ref('')
const wrap = ref(true)
const auto = ref(false)
const error = ref('')
const { copied, copy } = useClipboard()
let timer = null

const visibleLines = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? lines.value.filter(line => line.toLowerCase().includes(q)) : lines.value
})
const visibleText = computed(() => visibleLines.value.join('\n'))

async function load() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    const res = await api.logs(Number(level.value))
    lines.value = res.lines || []
    path.value = res.path || ''
  } catch (e) { error.value = e.message } finally { loading.value = false }
}
watch(auto, enabled => {
  clearInterval(timer)
  if (enabled) timer = setInterval(load, 10000)
})
onMounted(load)
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <section>
    <header class="page-head"><div><h1>日志</h1><p>筛选运行信息；自动刷新每 10 秒读取一次。</p></div><div class="actions"><select v-model="level" aria-label="日志行数" style="width:auto" @change="load"><option value="200">最近 200 行</option><option value="300">最近 300 行</option><option value="500">最近 500 行</option><option value="2000">最近 2000 行</option></select><button class="btn" :disabled="loading" @click="load"><AppIcon name="refresh" :size="15" />{{ loading ? '读取中…' : '刷新' }}</button></div></header>
    <p v-if="error" class="banner bad"><AppIcon name="alert-circle" :size="16" />{{ error }}</p>

    <div class="card">
      <div class="card-head log-toolbar">
        <div class="field"><input v-model="query" type="search" placeholder="过滤当前日志，例如 ERROR、UNHANDLED…" aria-label="过滤日志" /></div>
        <div class="actions"><label class="switch-row" title="自动换行"><span class="switch"><input v-model="wrap" type="checkbox" /><span class="switch-track" /></span><span class="small muted">换行</span></label><label class="switch-row" title="每 10 秒自动刷新"><span class="switch"><input v-model="auto" type="checkbox" /><span class="switch-track" /></span><span class="small muted">自动</span></label><button class="btn" :disabled="!visibleLines.length" @click="copy(visibleText)"><AppIcon :name="copied === visibleText ? 'check' : 'copy'" :size="15" />{{ copied === visibleText ? '已复制' : '复制' }}</button></div>
      </div>
      <div class="card-body">
        <div class="small muted" style="margin-bottom:10px">显示 {{ visibleLines.length }} / {{ lines.length }} 行{{ query ? ` · 过滤“${query}”` : '' }}</div>
        <pre v-if="visibleLines.length" class="logbox" :style="{ whiteSpace: wrap ? 'pre-wrap' : 'pre' }">{{ visibleText }}</pre>
        <div v-else class="logbox log-empty">{{ query ? '没有匹配当前过滤条件的日志' : '暂无日志' }}</div>
        <details v-if="path" class="technical-details"><summary>日志文件位置</summary><p><code>{{ path }}</code></p></details>
      </div>
    </div>
  </section>
</template>
