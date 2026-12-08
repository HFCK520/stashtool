<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { api } from '../api'
import AppIcon from '../components/AppIcon.vue'
import SettingsForm from '../components/SettingsForm.vue'
import { GROUP_DESCRIPTIONS, GROUP_ICONS, SECTION_OF, SETTINGS_SECTIONS, sectionOf } from '../config-ui'
import { replace, route, settingsPath } from '../router'
import { loadSchema, store } from '../store'

const formRef = ref(null)
const state = ref({ dirty: false, saving: false, loading: true })
const searchQuery = ref('')
const restoreMsg = ref('')
const restoreOk = ref(true)

const groups = computed(() => (store.schema.groups || []).filter(g => sectionOf(g.id) !== 'page'))
const sections = computed(() => SETTINGS_SECTIONS.map(section => ({
  ...section,
  groups: groups.value.filter(group => (SECTION_OF[group.id] || 'app') === section.id),
})).filter(section => section.groups.length))
const activeId = computed(() => {
  const wanted = route.query.group
  if (wanted && groups.value.some(group => group.id === wanted)) return wanted
  return sections.value[0]?.groups[0]?.id || ''
})
const activeInfo = computed(() => groups.value.find(group => group.id === activeId.value) || {})
const activeFields = computed(() => (store.schema.fields || []).filter(field => field.group === activeId.value))
const restartHint = computed(() => {
  const count = activeFields.value.filter(field => field.restart).length
  if (!count) return ''
  return count === activeFields.value.length ? '本组修改后需重启' : `${count} 项修改后需重启`
})
const normalizedQuery = computed(() => searchQuery.value.trim().toLowerCase())
function matchingFields(groupId) {
  const q = normalizedQuery.value
  if (!q) return []
  return (store.schema.fields || []).filter(field => field.group === groupId &&
    `${field.label} ${field.key} ${field.help || ''}`.toLowerCase().includes(q))
}
function groupVisible(group) {
  const q = normalizedQuery.value
  if (!q) return true
  return `${group.name} ${GROUP_DESCRIPTIONS[group.id] || ''}`.toLowerCase().includes(q) || matchingFields(group.id).length > 0
}
const hasVisibleGroups = computed(() => groups.value.some(groupVisible))

function pick(id) {
  if (id === activeId.value && !normalizedQuery.value) return
  const field = normalizedQuery.value ? matchingFields(id)[0]?.key : ''
  replace(settingsPath(id, field))
}
function onState(value) {
  state.value = value
  store.formDirty = value.dirty
}
watch(() => state.value.dirty, value => { store.formDirty = value })

const backupHref = computed(() => api.backupUrl())
async function onRestore(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  restoreMsg.value = ''
  if (!window.confirm(`确定从「${file.name}」恢复配置？现有同名配置会被覆盖。`)) return
  try {
    const body = JSON.parse(await file.text())
    const result = await api.restore(body)
    restoreOk.value = true
    restoreMsg.value = `已恢复 ${result.restored} 项` +
      (result.restart_required?.length ? `，需重启：${result.restart_required.join('、')}` : '，配置已生效')
    await loadSchema()
  } catch (error) {
    restoreOk.value = false
    restoreMsg.value = `恢复失败：${error.message}`
  }
}

onMounted(() => { if (!store.schema.fields.length) loadSchema() })
</script>

<template>
  <section class="settings-page">
    <header class="page-head">
      <div><h1>设置</h1><p>按业务分组查找配置；搜索可直接定位字段。</p></div>
      <span :class="['badge', state.dirty ? 'warn' : 'ok']">
        <AppIcon :name="state.dirty ? 'clock' : 'check-circle'" :size="13" />{{ state.dirty ? '有未保存修改' : '所有更改已保存' }}
      </span>
    </header>

    <div class="settings-layout">
      <aside class="settings-nav">
        <div class="settings-search"><AppIcon name="search" :size="15" /><input v-model="searchQuery" type="search" placeholder="搜索设置或配置键…" aria-label="搜索设置" /></div>
        <div class="settings-nav-list">
          <template v-for="section in sections" :key="section.id">
            <div class="settings-group-label">{{ section.name.toUpperCase() }}</div>
            <button v-for="group in section.groups" v-show="groupVisible(group)" :key="group.id"
                    :class="['settings-nav-item', { active: activeId === group.id }]" @click="pick(group.id)">
              <AppIcon :name="GROUP_ICONS[group.id] || 'settings'" :size="15" /><span>{{ group.name }}</span>
            </button>
          </template>
          <p v-if="!hasVisibleGroups" class="muted small" style="padding:12px 10px">没有匹配的设置</p>
        </div>
      </aside>

      <div>
        <div class="card settings-panel">
          <div class="settings-panel-head">
            <div class="settings-panel-title"><h2>{{ activeInfo.name || '加载中…' }}</h2><span v-if="restartHint" class="badge warn">{{ restartHint }}</span></div>
            <p>{{ GROUP_DESCRIPTIONS[activeId] || '改动写回配置文件，标记需重启的项目在重启后生效。' }}</p>
          </div>
          <SettingsForm ref="formRef" :schema="store.schema" :group="activeId"
                        :focus-key="route.query.field || ''" @state="onState" />
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>配置备份</h3><p>备份包含密钥，请妥善保存；恢复前会逐键校验。</p></div>
            <div class="actions">
              <a class="ghost-btn" :href="backupHref"><AppIcon name="download" :size="15" />下载备份</a>
              <label class="ghost-btn"><AppIcon name="upload" :size="15" />从文件恢复<input type="file" accept="application/json" hidden @change="onRestore" /></label>
            </div>
          </div>
          <div v-if="restoreMsg" class="card-body" style="padding-top:0"><p :class="['banner', restoreOk ? 'ok' : 'bad']" style="margin:0"><AppIcon :name="restoreOk ? 'check-circle' : 'alert-circle'" :size="16" />{{ restoreMsg }}</p></div>
        </div>
      </div>
    </div>

    <div v-if="state.dirty" class="savebar">
      <span class="dirty-hint">「{{ activeInfo.name }}」有未保存的修改</span>
      <div class="actions"><button class="btn quiet" @click="formRef?.reset()">撤销</button><button class="btn primary" :disabled="state.saving" @click="formRef?.save()"><AppIcon name="save" :size="15" />{{ state.saving ? '保存中…' : '保存更改' }}</button></div>
    </div>
  </section>
</template>
