<template>
  <span ref="root" class="inline-flex shrink-0 items-center" :data-reorder-index="index">
    <UButton
      data-move="up"
      color="neutral"
      variant="ghost"
      size="xs"
      icon="i-ph-arrow-up-bold"
      :aria-label="`${t('a11y_move_up')}: ${label}`"
      :title="t('a11y_move_up')"
      :disabled="index <= 0"
      @click.stop="move(-1)"
    />
    <UButton
      data-move="down"
      color="neutral"
      variant="ghost"
      size="xs"
      icon="i-ph-arrow-down-bold"
      :aria-label="`${t('a11y_move_down')}: ${label}`"
      :title="t('a11y_move_down')"
      :disabled="index >= length - 1"
      @click.stop="move(1)"
    />
  </span>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { announce } from '~/utils/announce'

  const props = defineProps<{
    index: number
    length: number
    label: string
  }>()

  const emit = defineEmits<{ move: [index: number] }>()

  const { t } = useTranslate('common')
  const root = ref<HTMLElement | null>(null)

  async function move(step: -1 | 1) {
    const to = props.index + step
    const total = props.length
    const element = root.value
    const list = element?.closest('[data-reorder-list]')

    announce(t.value('a11y_moved_to_position', { item: props.label, position: to + 1, total }))
    emit('move', to)
    await nextTick()

    // The row moved, or (in a list without stable keys) its content did: find the new position.
    const moved = list
      ? [...list.querySelectorAll(`[data-reorder-index="${to}"]`)].filter(
          (candidate) => candidate.closest('[data-reorder-list]') === list
        )
      : [element]
    const names = step < 0 ? ['up', 'down'] : ['down', 'up']
    // A row may hold a second, hidden set for another screen size; that one can't take focus.
    for (const candidate of moved) {
      const button = names
        .map((name) =>
          candidate?.querySelector<HTMLElement>(`[data-move="${name}"]:not(:disabled)`)
        )
        .find(Boolean)
      button?.focus()
      if (button && document.activeElement === button) return
    }
  }
</script>
