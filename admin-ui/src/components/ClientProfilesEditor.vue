<script setup>
import { computed, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'

const props = defineProps({ modelValue: { type: Array, default: () => [] } })
const emit = defineEmits(['update:modelValue'])
const rows = ref([])

// 固定写法：本地 ref + watch(props) 同步 + commit(先改本地再 emit)。
// 用 computed + 每次 emit 整表时，同一 tick 内连续改两个字段后一次会覆盖前一次。
watch(() => props.modelValue, value => {
  const next = (Array.isArray(value) ? value : []).map(row => ({
    match: String(row?.match || ''),
    performer_type: row?.performer_type === 'BoxSet' ? 'BoxSet' : 'Person',
    playlist_native: !!row?.playlist_native,
  }))
  if (JSON.stringify(next) !== JSON.stringify(rows.value)) rows.value = next
}, { immediate: true })

const missing = computed(() => rows.value.filter(row => !row.match.trim()).length)
const duplicate = computed(() => {
  const seen = new Set()
  let dup = 0
  for (const row of rows.value) {
    const key = row.match.trim().toLowerCase()
    if (!key) continue
    if (seen.has(key)) dup += 1
    seen.add(key)
  }
  return dup
})

function commit(next) {
  rows.value = next
  emit('update:modelValue', next)
}
function update(index, key, value) {
  commit(rows.value.map((row, i) => i === index ? { ...row, [key]: value } : row))
}
function add() {
  commit([...rows.value, { match: '', performer_type: 'Person', playlist_native: false }])
}
function remove(index) {
  commit(rows.value.filter((_, i) => i !== index))
}
function presenterLabel(row) {
  return row.performer_type === 'BoxSet' ? '演员=合集' : '演员=人员'
}
function playlistLabel(row) {
  return row.playlist_native ? '原生播放列表' : '播放列表=合集'
}
</script>

<template>
  <div class="custom-library-editor">
    <div v-if="rows.length" class="custom-library-list">
      <article v-for="(row, index) in rows" :key="index" class="custom-library-card">
        <div class="custom-library-card-head">
          <div>
            <strong>{{ row.match.trim() || '新客户端档案' }}</strong>
            <code>{{ presenterLabel(row) }} · {{ playlistLabel(row) }}</code>
          </div>
          <button type="button" class="btn icon-btn danger"
                  :aria-label="`删除${row.match.trim() || '这个客户端档案'}`" title="删除档案"
                  @click="remove(index)"><AppIcon name="trash" :size="14" /></button>
        </div>
        <div class="custom-library-fields">
          <label class="custom-library-tags">匹配 UA 子串
            <input :value="row.match" type="text" placeholder="例如：Yamby、Dalvik、Infuse"
                   @input="update(index, 'match', $event.target.value)" />
          </label>
          <label>演员条目类型
            <select :value="row.performer_type" @change="update(index, 'performer_type', $event.target.value)">
              <option value="Person">人员（Person）</option>
              <option value="BoxSet">合集（BoxSet）</option>
            </select>
          </label>
          <label>播放列表
            <select :value="row.playlist_native ? 'native' : 'boxset'"
                    @change="update(index, 'playlist_native', $event.target.value === 'native')">
              <option value="boxset">按合集兼容（BoxSet）</option>
              <option value="native">原生播放列表（Playlist）</option>
            </select>
          </label>
        </div>
      </article>
    </div>
    <div v-else class="custom-library-empty">
      <AppIcon name="users" :size="22" />
      <span>还没有客户端档案；不填也能用，所有客户端走默认口径。</span>
    </div>
    <div class="custom-library-footer">
      <button type="button" class="btn" @click="add"><AppIcon name="plus" :size="14" />添加档案</button>
      <small class="muted">UA 按子串匹配，命中第一个档案即生效；没命中时用默认：演员=人员、播放列表=合集兼容。</small>
    </div>
    <p v-if="missing || duplicate" class="field-warning">
      <AppIcon name="alert-circle" :size="14" />
      <span v-if="missing">有 {{ missing }} 个档案缺少 UA 匹配关键词。</span>
      <span v-if="duplicate">有 {{ duplicate }} 个 UA 匹配关键词重复（只有第一条会生效）。</span>
    </p>
  </div>
</template>
