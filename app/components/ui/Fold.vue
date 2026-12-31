<script setup lang="ts">
  /**
   * A section that shows its title and its main result, and opens on demand. Long pages use it for
   * everything after the answer the page exists for. The content is only built once it is opened.
   */
  const props = withDefaults(
    defineProps<{
      title: string
      /** The result in a few words, readable without opening, for example "Stable · 90 days". */
      summary?: string
      /** Open from the start: always, never, or only where there is room (tablet and wider). */
      open?: boolean | 'desktop'
      /** Anchor of the section. A link to it opens the section. */
      sectionId?: string
    }>(),
    { summary: undefined, open: false, sectionId: undefined }
  )

  const emit = defineEmits<{ open: [] }>()

  const route = useRoute()
  const contentId = useId()
  const isPhone = useIsPhoneHint()
  const isOpen = ref(props.open === true || (props.open === 'desktop' && !isPhone.value))
  const wasOpened = ref(isOpen.value)

  function setOpen(value: boolean) {
    isOpen.value = value
    if (!value || wasOpened.value) return
    wasOpened.value = true
    emit('open')
  }

  onMounted(() => {
    if (props.open === 'desktop') setOpen(window.matchMedia('(min-width: 768px)').matches)
  })

  watch(
    () => route.hash,
    (hash) => {
      if (props.sectionId && hash === `#${props.sectionId}`) setOpen(true)
    },
    { immediate: true }
  )

  defineExpose({ open: () => setOpen(true) })
</script>

<template>
  <section
    :id="sectionId"
    class="scroll-mt-20 rounded-xl border border-default bg-default"
    data-slot="fold"
  >
    <h2>
      <button
        type="button"
        class="flex min-h-14 w-full items-center gap-3 rounded-xl px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-primary sm:px-5"
        :aria-expanded="isOpen"
        :aria-controls="contentId"
        @click="setOpen(!isOpen)"
      >
        <!-- The summary moves below the title where both don't fit side by side. -->
        <span class="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
          <span class="text-base font-semibold text-highlighted">{{ title }}</span>
          <span class="max-w-full truncate text-sm tabular-nums text-muted">{{ summary }}</span>
        </span>
        <UIcon
          name="i-ph-caret-down-bold"
          class="size-4 shrink-0 text-dimmed transition-transform"
          :class="isOpen && 'rotate-180'"
        />
      </button>
    </h2>
    <div v-show="isOpen" :id="contentId" class="px-4 pb-4 pt-1 sm:px-5 sm:pb-5">
      <slot v-if="wasOpened" />
    </div>
  </section>
</template>
