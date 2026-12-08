<script setup>
import { defineAsyncComponent, onMounted, ref, watch } from 'vue'
import { api } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { useClipboard } from '../composables/useClipboard'
import { useServerAccess } from '../composables/useServerAccess'
import { push, route, settingsPath } from '../router'
import { GATEWAY_TABS } from '../routes.meta'
import { loadAll, store } from '../store'

const CustomCss = defineAsyncComponent(() => import('./CustomCss.vue'))
const Covers = defineAsyncComponent(() => import('./Covers.vue'))
const PublicMode = defineAsyncComponent(() => import('./PublicMode.vue'))
const DataBridges = defineAsyncComponent(() => import('./DataBridges.vue'))

const libs = ref([])
const { embyOrigin, webClientUrl, loadServerAccess } = useServerAccess()
const { copied, copy } = useClipboard()
const shortcuts = [
  { id: 'server', name: '服务端身份', desc: '名称、ID、版本与端口', icon: 'server' },
  { id: 'libraries', name: '媒体库', desc: '库顺序、标签库与自定义库', icon: 'library' },
  { id: 'clients', name: '客户端', desc: '设备档案与兼容策略', icon: 'users' },
  { id: 'images', name: '图片与预览', desc: '封面裁切、缓存与动态预览', icon: 'image' },
  { id: 'playback', name: '播放', desc: '播放源、时间轴与媒体信息', icon: 'play' },
  { id: 'search', name: '搜索与筛选', desc: '标签、年份与结果排序', icon: 'search' },
  { id: 'appearance', name: '网页端外观', desc: '品牌、主题与首页内容', icon: 'eye' },
]

function validTab(id) { return GATEWAY_TABS.some(tab => tab.id === id) }
function tabFromLocation() {
  const raw = String(window.location.hash || '').split('?')[1] || ''
  const id = new URLSearchParams(raw).get('tab')
  return validTab(id) ? id : 'gateway'
}
const tab = ref(tabFromLocation())
const visited = ref(new Set([tab.value]))
watch(() => route.query?.tab, value => {
  const id = validTab(value) ? value : 'gateway'
  if (tab.value !== id) tab.value = id
})
watch(tab, id => { visited.value.add(id) })
function selectTab(id) {
  if (tab.value === id) return
  // 页内切换保留未保存编辑；离开整个网关时仍由全局脏数据拦截保护。
  push(id === 'gateway' ? '/gateway' : `/gateway?tab=${id}`, { force: true })
}
async function loadLibs() {
  try { libs.value = (await api.libraries()).items } catch { libs.value = [] }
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
onMounted(() => {
  loadLibs()
  loadServerAccess()
  if (!store.status) loadAll()
})
</script>

<template>
  <section>
    <header class="page-head">
      <div><h1>Emby 网关</h1><p>客户端接入、媒体增强与随网关下发的功能。</p></div>
      <button class="btn primary" @click="push(settingsPath('server'))"><AppIcon name="settings" :size="16" />网关设置</button>
    </header>

    <div class="tabs" role="tablist" aria-label="网关功能">
      <button v-for="item in GATEWAY_TABS" :key="item.id" :class="['tab', { active: tab === item.id }]" role="tab" :aria-selected="tab === item.id" @click="selectTab(item.id)">
        <AppIcon :name="item.icon" :size="15" />{{ item.name }}
      </button>
    </div>

    <div v-show="tab === 'gateway'">
      <div class="gateway-grid">
        <div class="card">
          <div class="card-head"><div><h2>服务与协议</h2><p>{{ store.status?.emby.server_name || 'Stash 媒体服务器' }} · {{ store.status?.emby.version || '…' }}</p></div><span class="badge ok">运行中</span></div>
          <div class="card-body">
            <div class="setting-copy"><strong>协议入口</strong><small><code>/emby</code>（裸路径等价） · Token {{ store.status?.emby.token_set ? '已设置' : '未设置' }}</small></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px"><button class="btn" @click="push(settingsPath('security'))"><AppIcon name="shield" :size="15" />用户与访问</button><a class="ghost-btn" :href="webClientUrl" target="_blank" rel="noopener"><AppIcon name="external" :size="15" />打开网页端</a></div>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>客户端接入</h2><p>在第三方播放器中添加 Emby 服务器</p></div></div>
          <div class="card-body"><div class="access-box"><code>{{ embyOrigin }}</code><button class="btn" @click="copy(embyOrigin)"><AppIcon :name="copied === embyOrigin ? 'check' : 'copy'" :size="14" />{{ copied === embyOrigin ? '已复制' : '复制' }}</button></div><p class="small muted" style="margin:12px 0 0">地址使用当前访问主机名与 Emby 端口；客户端账号在「用户与访问」中维护。</p></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>网关配置</h2><p>按任务进入对应设置，每个入口都说明用途。</p></div></div>
        <div class="card-body"><div class="setting-shortcuts"><button v-for="item in shortcuts" :key="item.id" class="shortcut" @click="push(settingsPath(item.id))"><AppIcon :name="item.icon" :size="17" /><span><strong>{{ item.name }}</strong><small>{{ item.desc }}</small></span><AppIcon name="chevron-right" :size="14" /></button></div></div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>对外媒体库</h2><p>{{ libs.length }} 个媒体库已向客户端开放</p></div><button class="card-link" @click="push(settingsPath('libraries'))">调整媒体库<AppIcon name="arrow-right" :size="14" /></button></div>
        <div class="card-body"><div v-if="libs.length" class="library-list"><div v-for="lib in libs" :key="lib.id" class="library-row"><span class="library-icon"><AppIcon :name="libraryIcon(lib)" :size="15" /></span><div><strong>{{ lib.name }}</strong><small>{{ libraryType(lib) }}</small></div></div></div><p v-else class="muted small">还没有媒体库。</p></div>
      </div>
    </div>

    <!-- 已访问标签保持挂载：切标签不丢脚本/数据桥的未保存编辑。 -->
    <CustomCss v-if="visited.has('customcss')" v-show="tab === 'customcss'" embedded />
    <Covers v-if="visited.has('covers')" v-show="tab === 'covers'" embedded />
    <PublicMode v-if="visited.has('public')" v-show="tab === 'public'" embedded />
    <DataBridges v-if="visited.has('bridges')" v-show="tab === 'bridges'" embedded />
  </section>
</template>
