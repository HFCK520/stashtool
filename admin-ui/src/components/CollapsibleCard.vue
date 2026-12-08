<script setup>
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'

const props = defineProps({
  title: { type: String, required: true },
  subtitle: { type: String, default: '' },
  icon: { type: String, default: 'settings' },
  open: { type: Boolean, default: false },
})
const emit = defineEmits(['update:open'])
const cls = computed(() => ({ collapsible: true, open: props.open }))
function toggle() { emit('update:open', !props.open) }
</script>

<template>
  <div :class="cls">
    <button type="button" class="collapsible-toggle" :aria-expanded="open" @click="toggle">
      <span class="collapsible-icon"><AppIcon :name="icon" :size="16" /></span>
      <span class="collapsible-copy"><strong>{{ title }}</strong><small v-if="subtitle">{{ subtitle }}</small></span>
      <span class="collapsible-chevron"><AppIcon name="chevron-down" :size="15" /></span>
    </button>
    <div v-if="open" class="collapsible-body"><slot /></div>
  </div>
</template>
