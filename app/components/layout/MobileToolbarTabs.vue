<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  export type MobileToolbarTab = {
    id: string
    label: string
    icon?: string
  }

  const props = defineProps<{
    items: MobileToolbarTab[]
    activeId: string
    selectLabel?: string
  }>()

  const emit = defineEmits<{
    select: [id: string]
  }>()

  const toolbarRef = ref<HTMLElement | null>(null)
  const showScrollHint = ref(false)

  const selectItems = computed(() =>
    props.items.map((item) => ({
      label: item.label,
      value: item.id
    }))
  )

  function updateScrollHint() {
    const element = toolbarRef.value
    if (!element) {
      showScrollHint.value = false
      return
    }
    showScrollHint.value = element.scrollWidth - element.scrollLeft - element.clientWidth > 16
  }

  function scrollActiveIntoView() {
    const container = toolbarRef.value
    if (!container) return
    const activeButton = container.querySelector<HTMLElement>('[data-active-tab="true"]')
    activeButton?.scrollIntoView({ inline: 'center', block: 'nearest' })
    updateScrollHint()
  }

  watch(
    () => props.activeId,
    () => nextTick(scrollActiveIntoView),
    { immediate: true }
  )

  let scrollContainer: HTMLElement | null = null

  onMounted(() => {
    scrollContainer = toolbarRef.value
    scrollContainer?.addEventListener('scroll', updateScrollHint, { passive: true })
    nextTick(scrollActiveIntoView)
  })

  onBeforeUnmount(() => {
    scrollContainer?.removeEventListener('scroll', updateScrollHint)
    scrollContainer = null
  })
</script>

<template>
  <div class="w-full">
    <div class="md:hidden">
      <USelect
        :model-value="activeId"
        :items="selectItems"
        value-key="value"
        label-key="label"
        :aria-label="selectLabel || t('a11y_section_navigation')"
        class="w-full"
        @update:model-value="
          (value: string) => {
            emit('select', value)
          }
        "
      />
    </div>

    <div class="relative hidden md:block">
      <div
        ref="toolbarRef"
        class="flex w-full snap-x snap-mandatory gap-2 overflow-x-auto scroll-smooth pb-1"
        :class="
          showScrollHint &&
          '[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)]'
        "
        role="tablist"
      >
        <UButton
          v-for="item in items"
          :key="item.id"
          role="tab"
          :aria-selected="activeId === item.id"
          :data-active-tab="activeId === item.id ? 'true' : undefined"
          :variant="activeId === item.id ? 'soft' : 'ghost'"
          :color="activeId === item.id ? 'primary' : 'neutral'"
          class="min-h-11 shrink-0 snap-center whitespace-nowrap"
          @click="
            () => {
              emit('select', item.id)
            }
          "
        >
          <UIcon v-if="item.icon" :name="item.icon" class="mr-2 size-4" />
          {{ item.label }}
        </UButton>
      </div>
    </div>
  </div>
</template>
