<script setup>
import { computed, onMounted, ref } from 'vue'
import { api, token } from '../api'
import AppIcon from '../components/AppIcon.vue'

defineProps({ embedded: { type: Boolean, default: false } })
const info = ref(null)
const error = ref('')
const notice = ref('')
const noticeType = ref('ok')
const busy = ref('')
const lastRun = ref(null)
const hasFailures = computed(() => (lastRun.value?.results || []).some(result => !result.ok))

async function load() {
  error.value = ''
  try { info.value = await api.covers() } catch (e) { error.value = e.message }
}
async function generate(id = '') {
  if (!id && !window.confirm('重新生成全部封面会占用一段时间和计算资源，确定继续？')) return
  busy.value = id || 'all'
  notice.value = ''
  error.value = ''
  try {
    const result = await api.generateCovers(id)
    lastRun.value = result
    const failed = (result.results || []).filter(item => !item.ok)
    noticeType.value = failed.length ? 'warn' : 'ok'
    notice.value = failed.length
      ? `生成完成：${result.done}/${result.total}；失败 ${failed.length} 个（${failed.map(item => `${item.id}：${item.error}`).join('；')}）`
      : `生成完成：${result.done}/${result.total}（已写入 covers-local）`
    await load()
  } catch (e) { error.value = e.message } finally { busy.value = '' }
}
async function refresh() {
  notice.value = ''
  try {
    const result = await api.refreshCovers()
    noticeType.value = 'ok'
    notice.value = `已清空内存缓存（${result.cleared} 项），下次请求重新出图`
    await load()
  } catch (e) { error.value = e.message }
}
function fmtSize(n) {
  if (!n) return '—'
  return n > 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`
}
function sourceLabel(row) {
  if (row.source === 'local') return ['本地生成', 'ok']
  if (row.source === 'shared') return ['共享目录', 'ok']
  return ['未生成', 'warn']
}
const nameOf = computed(() => Object.fromEntries((info.value?.libraries || []).map(row => [row.id, row.name])))
function libraryKind(row) {
  return String(row.id || '').startsWith('clib') ? '自定义媒体库' : '内置媒体库'
}
function previewUrl(row) {
  const value = token()
  return value ? `${row.preview}&AccessToken=${encodeURIComponent(value)}` : row.preview
}

// 下排小字：{库 id: 自定义文案}，空字符串=这张封面不显示；键不存在=用内置文案
const subtitles = ref({})
const savingSubtitle = ref('')

async function loadSubtitles() {
  try {
    const data = await api.settings()
    const map = data?.COVER_SUBTITLES
    subtitles.value = map && typeof map === 'object' && !Array.isArray(map) ? map : {}
  } catch {
    subtitles.value = {}
  }
}
async function persistSubtitles(next, row) {
  savingSubtitle.value = row.id
  error.value = ''
  try {
    await api.save({ COVER_SUBTITLES: next })
    subtitles.value = next
    await generate(row.id)   // 小字是烧进图里的，保存后立即按新文案重生成
  } catch (e) {
    error.value = e.message
  } finally {
    savingSubtitle.value = ''
  }
}
function saveSubtitle(row, text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (value === String(row.subtitle ?? '')) return
  persistSubtitles({ ...subtitles.value, [row.id]: value }, row)
}
function resetSubtitle(row) {
  const next = { ...subtitles.value }
  delete next[row.id]
  persistSubtitles(next, row)
}
onMounted(() => { loadSubtitles(); load() })
</script>

<template>
  <section>
    <header :class="embedded ? 'panel-head' : 'page-head'">
      <div><component :is="embedded ? 'h3' : 'h1'">库封面</component><p class="muted">动画 APNG 磁贴封面 · {{ info ? info.renderer : '正在读取渲染器' }} <span v-if="info" :class="['pill', info.ffmpeg ? 'ok' : 'bad']">ffmpeg {{ info.ffmpeg ? '可用' : '缺失' }}</span></p></div>
      <div class="actions"><button class="btn" :disabled="!info || !!busy" @click="refresh"><AppIcon name="refresh" :size="15" />清空缓存</button><button class="btn primary" :disabled="!info || !!busy" @click="generate()"><AppIcon name="image" :size="15" />{{ busy === 'all' ? '正在全部生成…' : '全部重新生成' }}</button></div>
    </header>
    <p v-if="error" class="banner bad"><AppIcon name="alert-circle" :size="16" />{{ error }}</p>
    <p v-if="notice" :class="['banner', noticeType]"><AppIcon :name="noticeType === 'ok' ? 'check-circle' : 'alert-circle'" :size="16" />{{ notice }}</p>
    <div v-if="busy === 'all'" class="progress-note">正在串行生成全部封面，完成后会自动刷新预览。期间可以继续查看其他页面，但不要重复提交。</div>

    <div v-if="info" class="card">
      <div class="card-head"><div><h2>媒体库封面</h2><p>{{ info.libraries.length }} 个媒体库 · 本地生成优先于共享目录 · 下排小字可直接编辑（清空=不显示）</p></div></div>
      <div class="card-body">
        <div class="cover-grid">
          <article v-for="row in info.libraries" :key="row.id" class="cover-card">
            <div class="cover-preview"><img v-if="row.has_cover" :src="previewUrl(row)" :alt="row.name" loading="lazy" /><AppIcon v-else name="image" :size="30" /><span :class="['badge', sourceLabel(row)[1]]">{{ sourceLabel(row)[0] }}</span></div>
            <div class="cover-info"><strong>{{ row.name }}</strong><small>{{ libraryKind(row) }}</small>
              <div class="cover-subtitle">
                <input :value="row.subtitle" :disabled="!!busy" spellcheck="false" maxlength="60"
                       :placeholder="row.subtitle_default ? `默认：${row.subtitle_default}` : '不显示小字'"
                       :aria-label="`${row.name} 封面的下排小字`"
                       @change="saveSubtitle(row, $event.target.value)" />
                <button v-if="row.subtitle_custom" type="button" class="cover-subtitle-reset" :disabled="!!busy" @click="resetSubtitle(row)">恢复默认</button>
              </div>
              <div class="cover-footer"><span class="small muted">{{ savingSubtitle === row.id ? '保存中…' : fmtSize(row.size) }}</span><button class="btn" :disabled="!!busy" @click="generate(row.id)"><AppIcon name="refresh" :size="14" />{{ busy === row.id ? '生成中…' : '重新生成' }}</button></div></div>
          </article>
        </div>
        <details class="technical-details"><summary>封面目录与读取顺序</summary><p>共享目录 <code>{{ info.dir }}</code>（外部任务预生成，只读）<br />本地目录 <code>{{ info.local_dir }}</code>（优先生效）</p></details>
      </div>
    </div>
    <div v-else-if="!error" class="card empty-state"><AppIcon name="image" :size="30" /><p>正在读取封面信息…</p></div>

    <div v-if="lastRun" class="card">
      <div class="card-head"><div><h2>上次生成结果</h2><p>{{ lastRun.done }}/{{ lastRun.total }} 成功{{ hasFailures ? '，请检查失败项' : '' }}</p></div></div>
      <div class="table-scroll"><table><thead><tr><th>库</th><th>结果</th><th>详情</th></tr></thead><tbody><tr v-for="result in lastRun.results" :key="result.id"><td>{{ nameOf[result.id] || result.id }}</td><td><span :class="['pill', result.ok ? 'ok' : 'bad']">{{ result.ok ? '成功' : '失败' }}</span></td><td class="muted">{{ result.ok ? `${fmtSize(result.size)} · ${result.seconds}s` : result.error }}</td></tr></tbody></table></div>
    </div>
  </section>
</template>
