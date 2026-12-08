<script setup>
import { computed, ref } from 'vue'
import { api } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { useClipboard } from '../composables/useClipboard'

const result = ref(null)
const running = ref(false)
const error = ref('')
const completedAt = ref(null)
const duration = ref(0)
const { copied, copy } = useClipboard()
const passed = computed(() => (result.value?.checks || []).filter(check => check.ok).length)
const durationText = computed(() => duration.value < 0.1 ? '<0.1' : duration.value.toFixed(1))
const report = computed(() => {
  if (!result.value) return ''
  const lines = (result.value.checks || []).map(check => `${check.ok ? 'PASS' : 'FAIL'} ${check.name}: ${check.detail}`)
  return [`stashtool 诊断：${result.value.ok ? '通过' : '有问题'}`, `时间：${completedAt.value?.toLocaleString('zh-CN') || '—'}`, ...lines].join('\n')
})

async function run() {
  running.value = true
  error.value = ''
  const started = performance.now()
  try {
    result.value = await api.diagnostics()
    completedAt.value = new Date()
    duration.value = (performance.now() - started) / 1000
  } catch (e) { error.value = e.message } finally { running.value = false }
}
</script>

<template>
  <section>
    <header class="page-head"><div><h1>诊断</h1><p>逐项检查 Stash 连接、GraphQL 查询、图片与访问凭据。</p></div><div class="actions"><button v-if="result" class="btn" @click="copy(report)"><AppIcon :name="copied === report ? 'check' : 'copy'" :size="15" />{{ copied === report ? '已复制' : '复制结果' }}</button><button class="btn primary" :disabled="running" @click="run"><AppIcon name="activity" :size="16" />{{ running ? '正在体检…' : result ? '重新体检' : '运行体检' }}</button></div></header>
    <p v-if="error" class="banner bad"><AppIcon name="alert-circle" :size="16" />{{ error }}</p>

    <template v-if="result">
      <div class="card diagnostic-summary"><span class="diagnostic-summary-icon"><AppIcon :name="result.ok ? 'check-circle' : 'alert-circle'" :size="22" /></span><div><h2>{{ result.ok ? '所有检查均通过' : '发现需要处理的问题' }}</h2><p>{{ completedAt?.toLocaleString('zh-CN') }} · 用时 {{ durationText }} 秒</p></div><span :class="['badge', result.ok ? 'ok' : 'bad']">{{ passed }} / {{ result.checks.length }} 通过</span></div>
      <div class="card"><div class="card-head"><div><h2>检查明细</h2><p>诊断只读取状态，不会写入任何配置。</p></div></div><div class="card-body"><div v-for="check in result.checks" :key="check.name" :class="['diag-row', { bad: !check.ok }]"><AppIcon :name="check.ok ? 'check-circle' : 'alert-circle'" :size="17" /><strong>{{ check.name }}</strong><small>{{ check.detail }}</small></div></div></div>
    </template>
    <div v-else class="card empty-state"><AppIcon name="activity" :size="34" /><h2>运行一次完整体检</h2><p>检查连接、查询、图片取回与访问凭据。整个过程只读，不会写任何配置。</p><button class="btn primary" :disabled="running" @click="run"><AppIcon name="activity" :size="16" />{{ running ? '正在体检…' : '开始体检' }}</button></div>
  </section>
</template>
