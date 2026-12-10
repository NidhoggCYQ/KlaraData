<template>
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-lg border border-black/10 bg-gradient-to-br from-[#1e222a] to-[#0b0c0f] text-white shadow-xs dark:border-white/12 dark:from-[#1e222a] dark:to-[#0b0c0f]"
    :class="sizeClass"
    aria-hidden="true"
  >
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" :class="svgClass">
      <path d="M7.3 6.3V17.7" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" />
      <path
        d="M15.8 6.9L10.6 12L16.2 17.7"
        stroke="currentColor"
        stroke-opacity="0.92"
        stroke-width="2.05"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx="16.4" cy="6.3" r="1.7" fill="#38BDF8" />
    </svg>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    size?: 'sm' | 'md' | 'lg'
  }>(),
  {
    size: 'md'
  }
)

const sizeClass = computed(() => {
  if (props.size === 'sm') return 'h-6 w-6 rounded-md'
  if (props.size === 'lg') return 'h-9 w-9 rounded-[10px]'
  return 'h-7 w-7 rounded-lg'
})

const svgClass = computed(() => {
  if (props.size === 'sm') return 'h-4 w-4'
  if (props.size === 'lg') return 'h-5 w-5'
  return 'h-4 w-4'
})
</script>
