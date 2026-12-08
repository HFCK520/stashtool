<script setup>
import { computed, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'

const props = defineProps({ modelValue: { type: Array, default: () => [] } })
const emit = defineEmits(['update:modelValue'])
const rows = ref([])
watch(() => props.modelValue, value => {
  const next = Array.isArray(value) ? value : []
  if (JSON.stringify(next) !== JSON.stringify(rows.value)) rows.value = next
}, { immediate: true })
const incomplete = computed(() => rows.value.some(row => !String(row.name || '').trim() || !(row.tags || []).length))

function commit(next) {
  rows.value = next
  emit('update:modelValue', next)
}
function update(index, key, value) {
  commit(rows.value.map((row, i) => i === index ? { ...row, [key]: value } : row))
}
function updateTags(index, text) {
  update(index, 'tags', String(text).split(/[,，]/).map(s => s.trim()).filter(Boolean))
}
function add() {
  let n = 1
  while (rows.value.some(row => row.id === `clib-${n}`)) n += 1
  commit([...rows.value, { id: `clib-${n}`, name: '', tags: [], logic: 'any' }])
}
function remove(index) {
  commit(rows.value.filter((_, i) => i !== index))
}
</script>

<template>
  <div class="custom-library-editor">
    <div v-if="rows.length" class="custom-library-list">
      <article v-for="(row, index) in rows" :key="row.id" class="custom-library-card">
        <div class="custom-library-card-head">
          <div><strong>{{ row.name || '未命名媒体库' }}</strong></div>
          <button type="button" class="btn icon-btn danger" :aria-label="`删除${row.name || '这个媒体库'}`" title="删除媒体库" @click="remove(index)"><AppIcon name="trash" :size="14" /></button>
        </div>
        <div class="custom-library-fields">
          <label>媒体库名称<input :value="row.name" type="text" placeholder="例如：VR 视频" @input="update(index, 'name', $event.target.value)" /></label>
          <label>匹配方式<select :value="row.logic || 'any'" @change="update(index, 'logic', $event.target.value)"><option value="any">命中任一标签</option><option value="all">同时包含全部标签</option></select></label>
          <label class="custom-library-tags">包含标签<input :value="(row.tags || []).join(', ')" type="text" placeholder="多个标签用逗号分隔" @input="updateTags(index, $event.target.value)" /></label>
        </div>
      </article>
    </div>
    <div v-else class="custom-library-empty"><AppIcon name="library" :size="22" /><span>还没有自定义媒体库，点击添加后只需填写名称和标签。</span></div>
    <div class="custom-library-footer"><button type="button" class="btn" @click="add"><AppIcon name="plus" :size="14" />添加媒体库</button><small class="muted">库标识自动生成；保存后自动加入上方的媒体库顺序。</small></div>
    <p v-if="incomplete" class="field-warning"><AppIcon name="alert-circle" :size="14" />每个媒体库都需要名称和至少一个标签，填写完整后才能保存。</p>
  </div>
</template>
