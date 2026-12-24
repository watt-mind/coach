<template>
  <div
    class="bg-default p-4 rounded-none sm:rounded-xl border-y sm:border border-x-0 sm:border-x border-default shadow-none sm:shadow-sm overflow-hidden relative group transition-all duration-300"
    :class="[canClick ? 'cursor-pointer hover:border-accented' : '']"
    @click="
      () => {
        void handleClick()
      }
    "
  >
    <div class="flex items-center justify-between mb-3">
      <div class="flex items-center gap-2">
        <span class="text-sm text-muted">{{ title }}</span>
      </div>
      <span v-if="score" class="text-xs font-medium" :class="scoreColorClass">
        {{ scoreLabel }}
      </span>
    </div>

    <div class="flex items-baseline gap-1 mb-2">
      <span class="text-2xl font-semibold tabular-nums text-highlighted">{{ displayScore }}</span>
      <span class="text-xs font-medium text-muted">/ 10</span>
    </div>

    <!-- Progress Bar -->
    <div class="h-1.5 w-full bg-elevated rounded-full overflow-hidden">
      <div
        class="h-full transition-all duration-1000 ease-out rounded-full"
        :class="progressBarClass"
        :style="{ width: `${Math.min((score || 0) * 10, 100)}%` }"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('performance')

  const props = defineProps<{
    title: string
    score?: number | null
    explanation?: string | null
    icon?: string
    color?: 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'cyan'
    compact?: boolean
  }>()

  const emit = defineEmits<{
    click: [
      data: {
        title: string
        score?: number | null
        explanation?: string | null
        color?: 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'cyan'
      }
    ]
  }>()

  // Determine if the card is clickable
  const canClick = computed(() => {
    return props.score !== null && props.score !== undefined && props.explanation
  })

  const handleClick = () => {
    // Only emit if there's a score AND an explanation
    if (props.score !== null && props.score !== undefined && props.explanation) {
      emit('click', {
        title: props.title,
        score: props.score,
        explanation: props.explanation,
        color: props.color
      })
    }
  }

  const displayScore = computed(() => {
    if (props.score === null || props.score === undefined) return '--'
    return Number.isInteger(props.score) ? props.score.toString() : props.score.toFixed(1)
  })

  // Colour only where it asks for attention: a good score needs none.
  const scoreColorClass = computed(() => {
    if (!props.score || props.score >= 5) return 'text-muted'
    return props.score >= 3 ? 'text-warning' : 'text-error'
  })

  const progressBarClass = computed(() => {
    if (!props.score || props.score >= 5) return 'bg-primary'
    return props.score >= 3 ? 'bg-warning' : 'bg-error'
  })

  const scoreLabel = computed(() => {
    if (!props.score) return t.value('score_no_data')
    if (props.score >= 9) return t.value('score_exceptional')
    if (props.score >= 7) return t.value('score_strong')
    if (props.score >= 5) return t.value('score_adequate')
    if (props.score >= 3) return t.value('score_needs_work')
    return t.value('score_poor')
  })
</script>
