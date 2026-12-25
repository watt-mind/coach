<template>
  <div class="flex min-w-0 items-center gap-1">
    <UDashboardSidebarCollapse />
    <UButton
      icon="i-ph-arrow-left-bold"
      color="neutral"
      variant="ghost"
      :to="history ? undefined : to"
      :aria-label="name"
      :title="iconOnly ? name : undefined"
      @click="
        () => {
          if (history) void goBack()
        }
      "
    >
      <span v-if="!iconOnly" class="hidden sm:inline">{{ name }}</span>
    </UButton>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  /** The way back in the bar at the top, the same on every page that a list or another page opens. */
  const props = defineProps<{
    /** The page this one belongs to. */
    to: string
    /** Names that page: "Back to reports". Without it the button says "Back". */
    label?: string
    /** For pages with their title in the bar, where the label has no room. */
    iconOnly?: boolean
    /** For pages reached from several places: returns to the last one, or to `to` without one. */
    history?: boolean
  }>()

  const { t } = useTranslate('common')
  const router = useRouter()

  const name = computed(() => props.label || t.value('a11y_back'))

  const goBack = () =>
    window.history.state?.back ? router.back() : navigateTo(props.to, { replace: true })
</script>
