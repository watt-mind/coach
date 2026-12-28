<template>
  <div>
    <div v-if="loading" class="rounded-xl border border-default bg-default p-4" role="status">
      <USkeleton v-for="i in 3" :key="i" class="my-3 h-8 w-full" />
    </div>

    <div
      v-else-if="status === 'error'"
      class="rounded-xl border border-default bg-default p-6 text-sm text-muted"
    >
      <p>{{ t('index_load_failed') }}</p>
      <UButton
        color="neutral"
        variant="outline"
        class="mt-3"
        icon="i-ph-arrows-clockwise-bold"
        @click="
          () => {
            void refresh()
          }
        "
      >
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>

    <UiEmptyState
      v-else-if="!shownPlans.length"
      icon="i-ph-clock-counter-clockwise-bold"
      :title="tl('plans_empty_title')"
      :description="search ? tl('plans_empty_search') : tl('plans_empty_past')"
    />

    <div v-else class="overflow-hidden rounded-xl border border-default bg-default">
      <div class="divide-y divide-default">
        <button
          v-for="plan in visiblePlans"
          :key="plan.id"
          type="button"
          class="flex min-h-16 w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
          @click="
            () => {
              void viewPlan(plan.id)
            }
          "
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-semibold text-highlighted">{{
              plan.name || plan.goal?.title || t('index_unnamed_plan')
            }}</span>
            <span class="mt-0.5 block text-sm text-muted">{{ planFacts(plan) }}</span>
          </span>
          <UBadge
            :color="plan.status === 'COMPLETED' ? 'success' : 'neutral'"
            variant="soft"
            size="sm"
            class="shrink-0"
          >
            {{ statusLabel(plan.status) }}
          </UBadge>
          <UIcon name="i-ph-caret-right-bold" class="size-4 shrink-0 text-dimmed" />
        </button>
      </div>
      <button
        v-if="shownPlans.length > visiblePlans.length"
        type="button"
        class="min-h-12 w-full border-t border-default px-4 text-sm font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        @click="isExpanded = true"
      >
        {{ t('index_show_all', { count: shownPlans.length }) }}
      </button>
    </div>

    <PlanOverviewModal v-model:open="isDetailOpen" :plan="detail" :loading="loadingDetail" />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { searchKey } from '~/utils/search-key'
  import PlanOverviewModal from '~/components/plans/PlanOverviewModal.vue'

  /** The plans an athlete finished, stopped or never started. The active one is on the plan page. */
  const props = defineProps<{ search?: string }>()

  const FIRST_PLANS = 10

  const { t } = useTranslate('plans')
  const { t: tl } = useTranslate('library')
  const { formatLocalizedDate } = useLocalizedDate()
  const { errorText } = useServerMessage()
  const toast = useToast()

  // Plain $fetch in the browser only: on the server it carries no session cookie.
  const { data, status, refresh } = useAsyncData<any[]>(
    'past-plans',
    () => ($fetch as any)('/api/plans'),
    { server: false, default: () => [] }
  )
  // `idle` until the browser starts the request.
  const loading = computed(() => status.value === 'idle' || status.value === 'pending')

  const isExpanded = ref(false)
  const shownPlans = computed(() => {
    const query = searchKey(props.search?.trim())
    return (data.value || []).filter(
      (plan: any) =>
        !plan.isTemplate &&
        (!query || searchKey(`${plan.name || ''} ${plan.goal?.title || ''}`).includes(query))
    )
  })
  const visiblePlans = computed(() =>
    isExpanded.value ? shownPlans.value : shownPlans.value.slice(0, FIRST_PLANS)
  )

  function planFacts(plan: any) {
    const weeks = (plan.blocks || []).reduce(
      (total: number, block: any) => total + (block._count?.weeks || 0),
      0
    )
    const start = plan.startDate
      ? formatLocalizedDate(plan.startDate, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC'
        })
      : ''
    return [start, weeks ? tl.value('plans_weeks', { count: weeks }) : '']
      .filter(Boolean)
      .join(' · ')
  }

  function statusLabel(value: string) {
    return ['COMPLETED', 'ABANDONED', 'ARCHIVED', 'ACTIVE', 'DRAFT'].includes(value)
      ? t.value(`index_status_${value.toLowerCase()}`)
      : value
  }

  const isDetailOpen = ref(false)
  const detail = ref<any>(null)
  const loadingDetail = ref(false)

  // Only the plan opened last may fill or close the dialog.
  let latestView = 0

  async function viewPlan(planId: string) {
    const view = ++latestView
    isDetailOpen.value = true
    loadingDetail.value = true
    detail.value = null
    try {
      const loaded = await $fetch<any, string & {}>(`/api/plans/${planId}`)
      if (view === latestView) detail.value = loaded
    } catch (error: any) {
      if (view !== latestView) return
      toast.add({
        title: t.value('page_error'),
        description: errorText(error) || t.value('index_load_failed'),
        color: 'error'
      })
      isDetailOpen.value = false
    } finally {
      if (view === latestView) loadingDetail.value = false
    }
  }
</script>
