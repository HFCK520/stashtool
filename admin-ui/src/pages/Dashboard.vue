<script setup>
import { computed, onMounted, ref } from 'vue'
import { api } from '../api'
import AppIcon from '../components/AppIcon.vue'
import SettingsForm from '../components/SettingsForm.vue'
import { useClipboard } from '../composables/useClipboard'
import { useServerAccess } from '../composables/useServerAccess'
import { push, settingsPath } from '../router'
import { loadAll, store } from '../store'

const libs = ref([])
const testing = ref(false)
const testResult = ref(null)
const formRef = ref(null)
const formState = ref({ dirty: false, saving: false, loading: true })
const lastUpdated = ref(null)
const { embyOrigin, loadServerAccess } = useServerAccess()
const { copied, copy } = useClipboard()

const status = computed(() => store.status)
const stash = computed(() => status.value?.stash || {})
const stats = computed(() => stash.value.stats || {})
// 公共模式：给别人看这块屏幕时，统计数量与媒体库名称默认遮蔽；
// 「显示数据」只在当前页面内存里生效，切走/刷新即重新遮蔽。
const publicMode = computed(() => Boolean(status.value?.public_mode))
const revealed = ref(false)
const masked = computed(() => publicMode.value && !revealed.value)
const cards = computed(() => ([
  { label: '场景', value: stats.value.scene_count, icon: 'film', hint: 'Stash 媒体条目' },
  { label: '演员', value: stats.value.performer_count, icon: 'users', hint: '演员资料' },
  { label: '工作室', value: stats.value.studio_count, icon: 'building', hint: '工作室与制作方' },
  { label: '标签', value: stats.value.tag_count, icon: 'tag', hint: '分类与筛选标签' },
]))
const scriptSummary = '管理网页端与客户端增强'

function number(value) {
  return value === undefined || value === null ? '—' : new Intl.NumberFormat('zh-CN').format(value)
}
function uptime(seconds) {
  if (!seconds && seconds !== 0) return '—'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days) return `${days} 天 ${hours} 小时`
  if (hours) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分钟`
}
function updatedAt() {
  return lastUpdated.value
    ? lastUpdated.value.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : '刚刚'
}
function libraryIcon(lib) {
  if (lib.id === 'stash-performers') return 'users'
  if (lib.id === 'stash-studios') return 'building'
  if (lib.id === 'stash-groups') return 'layers'
  if (lib.id?.startsWith('tag')) return 'tag'
  if (lib.id?.startsWith('clib')) return 'library'
  return 'film'
}
function libraryType(lib) {
  if (lib.id?.startsWith('tag')) return '标签媒体库'
  if (lib.id?.startsWith('clib')) return '自定义媒体库'
  return ({ movies: '视频', folder: '媒体库', boxsets: '合集' })[lib.collection_type] || '媒体库'
}

async function loadLibs() {
  try { libs.value = (await api.libraries()).items } catch { libs.value = [] }
}
async function test() {
  testing.value = true
  testResult.value = null
  try {
    testResult.value = await api.checkStash()
    await loadAll()
    lastUpdated.value = new Date()
  } catch (error) {
    testResult.value = { ok: false, error: error.message }
  } finally {
    testing.value = false
  }
}
async function refresh() {
  await Promise.all([loadAll(), loadLibs(), loadServerAccess(true)])
  lastUpdated.value = new Date()
}
function onState(state) {
  formState.value = state
  store.formDirty = state.dirty
}
async function copyOrigin() {
  const ok = await copy(embyOrigin.value)
  if (!ok) testResult.value = { ok: false, error: '复制失败，请手动选择地址复制' }
}

onMounted(async () => {
  await Promise.all([loadLibs(), loadServerAccess()])
  lastUpdated.value = new Date()
})
</script>

<template>
  <section>
    <header class="page-head">
      <div><h1>概览</h1><p>服务状态、媒体库与 Stash 连接，一屏掌握运行情况。</p></div>
      <div class="actions">
        <button class="btn" :disabled="store.loading" @click="refresh">
          <AppIcon name="refresh" :size="16" />{{ store.loading ? '刷新中…' : '刷新' }}
        </button>
        <button class="btn primary" :disabled="testing" @click="test">
          <AppIcon name="activity" :size="16" />{{ testing ? '正在检查…' : '测试 Stash 连接' }}
        </button>
      </div>
    </header>

    <p v-if="store.error" class="banner bad"><AppIcon name="alert-circle" :size="16" />{{ store.error }}</p>
    <p v-if="testResult" :class="['banner', testResult.ok ? 'ok' : 'bad']">
      <AppIcon :name="testResult.ok ? 'check-circle' : 'alert-circle'" :size="16" />
      {{ testResult.ok ? `连接正常：${testResult.version}` : `连接失败：${testResult.error}` }}
    </p>

    <div v-if="publicMode" class="banner plain privacy-note">
      <AppIcon name="shield" :size="16" />
      <span>{{ masked ? '公共模式已开启：统计数量与媒体库名称已遮蔽，便于把屏幕给别人看。' : '公共模式已开启：当前显示真实数据，离开本页或刷新后自动重新遮蔽。' }}</span>
      <button class="btn quiet" @click="revealed = !revealed">
        <AppIcon :name="masked ? 'eye' : 'eye-off'" :size="15" />{{ masked ? '显示数据' : '重新遮蔽' }}
      </button>
    </div>

    <div v-if="status" class="status-strip">
      <div class="service-status">
        <div :class="['status-icon', { bad: !stash.connected }]"><AppIcon :name="stash.connected ? 'check' : 'x'" :size="18" /></div>
        <div><strong>Stash 数据源</strong><small>{{ stash.connected ? `已连接 · ${stash.version}` : '连接断开' }}</small></div>
      </div>
      <div class="service-status">
        <div class="status-icon"><AppIcon name="check" :size="18" /></div>
        <div><strong>Emby 网关</strong><small>服务运行中 · {{ status.emby.version }}</small></div>
      </div>
      <div class="status-tail">
        <span>运行时长<strong>{{ uptime(status.uptime_seconds) }}</strong></span>
        <span>最近更新<strong>{{ updatedAt() }}</strong></span>
      </div>
    </div>

    <div v-if="status" class="metrics">
      <div v-for="card in cards" :key="card.label" class="metric">
        <div class="metric-top"><span>{{ card.label }}</span><AppIcon :name="card.icon" :size="17" /></div>
        <strong v-if="masked" class="masked-value" aria-label="公共模式下已隐藏">••••</strong>
        <strong v-else>{{ number(card.value) }}</strong>
        <small>{{ masked ? '公共模式下已隐藏' : card.hint }}</small>
      </div>
    </div>

    <div class="dashboard-grid">
      <div class="card">
        <div class="card-head">
          <div><h2>对外媒体库</h2><p>{{ masked ? '公共模式下不显示数量与库名' : `${libs.length} 个媒体库 · 按客户端中的显示顺序排列` }}</p></div>
          <button class="card-link" @click="push(settingsPath('libraries'))">管理媒体库<AppIcon name="arrow-right" :size="14" /></button>
        </div>
        <div class="card-body">
          <div v-if="libs.length" :class="['library-list', { 'is-masked': masked }]">
            <div v-for="(lib, index) in libs" :key="lib.id" class="library-row">
              <span class="library-icon"><AppIcon :name="libraryIcon(lib)" :size="15" /></span>
              <div><strong>{{ lib.name }}</strong><small>{{ libraryType(lib) }}</small></div>
              <span class="library-index">{{ String(index + 1).padStart(2, '0') }}</span>
            </div>
          </div>
          <div v-else class="empty-state"><AppIcon name="library" :size="28" /><h3>还没有对外媒体库</h3><p>检查「设置 → 媒体库」中的媒体库顺序与自定义媒体库。</p><button class="btn" @click="push(settingsPath('libraries'))">配置媒体库</button></div>
        </div>
      </div>

      <div class="dashboard-side">
        <div class="card">
          <div class="card-head"><div><h2>常用操作</h2><p>从高频任务直接进入</p></div></div>
          <div class="card-body quick-list">
            <button class="quick-item" @click="push('/gateway')"><span class="quick-icon"><AppIcon name="link" :size="16" /></span><span><span class="quick-name">客户端接入</span><small>复制地址与查看账号设置</small></span><AppIcon name="chevron-right" :size="15" /></button>
            <button class="quick-item" @click="push('/gateway?tab=customcss')"><span class="quick-icon"><AppIcon name="code" :size="16" /></span><span><span class="quick-name">管理注入脚本</span><small>{{ scriptSummary }}</small></span><AppIcon name="chevron-right" :size="15" /></button>
            <button class="quick-item" @click="push('/diagnostics')"><span class="quick-icon"><AppIcon name="activity" :size="16" /></span><span><span class="quick-name">运行诊断</span><small>连接、查询、图片与凭据</small></span><AppIcon name="chevron-right" :size="15" /></button>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>客户端接入</h2><p>在播放器中添加 Emby 服务器</p></div></div>
          <div class="card-body"><div class="access-box"><code>{{ embyOrigin }}</code><button class="btn" @click="copyOrigin"><AppIcon :name="copied === embyOrigin ? 'check' : 'copy'" :size="14" />{{ copied === embyOrigin ? '已复制' : '复制' }}</button></div></div>
        </div>
      </div>
    </div>

    <div class="card connection">
      <div class="card-head">
        <div><h2>Stash 连接</h2><p>当前使用已保存的配置；修改后保存并重启生效。</p></div>
        <div class="actions"><span class="badge warn">修改后需重启</span><button class="btn" :disabled="!formState.dirty" @click="formRef?.reset()">撤销</button><button class="btn primary" :disabled="!formState.dirty || formState.saving" @click="formRef?.save()"><AppIcon name="save" :size="15" />{{ formState.saving ? '保存中…' : '保存' }}</button></div>
      </div>
      <SettingsForm ref="formRef" :schema="store.schema" group="connection" @state="onState" />
    </div>
  </section>
</template>
