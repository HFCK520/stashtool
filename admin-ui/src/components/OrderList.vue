<script setup>
// 媒体库顺序编辑器：拖动 + 上下移动 + 键盘可操作按钮。
import { computed, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'

const props = defineProps({
  modelValue: { type: String, default: '' },
  catalog: { type: Array, default: () => [] },
})
const emit = defineEmits(['update:modelValue'])
const rows = ref([])
const drag = ref(null)
const listEl = ref(null)
const pick = ref('')

const labelOf = computed(() => Object.fromEntries(props.catalog.map(c => [c.id, c.name])))
const available = computed(() => props.catalog.filter(c => !rows.value.includes(c.id)))
function parse(text) { return String(text || '').split('\n').map(s => s.trim()).filter(Boolean) }
function commit() { emit('update:modelValue', rows.value.join('\n')) }
watch(() => props.modelValue, value => {
  const next = parse(value)
  if (next.join('\n') !== rows.value.join('\n')) rows.value = next
}, { immediate: true })
function move(from, to) {
  if (to < 0 || to >= rows.value.length || from === to) return
  const copy = rows.value.slice()
  const [item] = copy.splice(from, 1)
  copy.splice(to, 0, item)
  rows.value = copy
  commit()
}
function add() {
  if (!pick.value) return
  rows.value = [...rows.value, pick.value]
  pick.value = ''
  commit()
}
function remove(id) { rows.value = rows.value.filter(x => x !== id); commit() }
function onPointerDown(event, index) {
  if (event.button !== undefined && event.button !== 0) return
  const rowEl = event.currentTarget.closest('.order-row')
  drag.value = { id: rows.value[index], startY: event.clientY, index }
  rowEl?.setPointerCapture?.(event.pointerId)
  event.preventDefault()
}
function onPointerMove(event) {
  if (!drag.value || !listEl.value) return
  const rect = listEl.value.getBoundingClientRect()
  const rowH = rect.height / Math.max(rows.value.length, 1)
  const target = Math.min(rows.value.length - 1, Math.max(0, Math.floor((event.clientY - rect.top) / rowH)))
  const from = rows.value.indexOf(drag.value.id)
  if (target !== from) move(from, target)
}
function onPointerUp() { drag.value = null }
</script>

<template>
  <div class="order-field">
    <div ref="listEl" class="order-list" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp">
      <div v-for="(id, index) in rows" :key="id" :class="['order-row', { dragging: drag && drag.id === id }]">
        <span class="order-handle" role="button" aria-label="拖动排序" title="拖动排序" @pointerdown="onPointerDown($event, index)"><AppIcon name="grip" :size="17" /></span>
        <span class="order-name">{{ labelOf[id] || id }}</span>
        <span class="order-actions">
          <button type="button" :disabled="index === 0" title="上移" aria-label="上移" @click="move(index, index - 1)"><AppIcon name="arrow-up" :size="14" /></button>
          <button type="button" :disabled="index === rows.length - 1" title="下移" aria-label="下移" @click="move(index, index + 1)"><AppIcon name="arrow-down" :size="14" /></button>
          <button type="button" title="移出" aria-label="移出" @click="remove(id)"><AppIcon name="x" :size="14" /></button>
        </span>
      </div>
      <p v-if="!rows.length" class="muted">还没有媒体库，从下面添加。</p>
    </div>
    <div v-if="available.length" class="order-add">
      <select v-model="pick" aria-label="选择要添加的媒体库"><option value="">添加媒体库…</option><option v-for="item in available" :key="item.id" :value="item.id">{{ item.name }}</option></select>
      <button type="button" class="btn" :disabled="!pick" @click="add"><AppIcon name="plus" :size="14" />添加</button>
    </div>
  </div>
</template>
