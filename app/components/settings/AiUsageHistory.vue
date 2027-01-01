<template>
  <component
    :is="hideTitle ? UCard : UiFold"
    v-bind="
      hideTitle
        ? {}
        : {
            title: t('usage_history_header'),
            summary: data ? t('usage_requests_count', { count: data.pagination?.total ?? 0 }) : ''
          }
    "
  >
    <div class="flex flex-col flex-1 w-full">
      <!-- Filters -->
      <div class="flex items-center gap-2 pb-3 border-b border-default">
        <UInput
          v-model="globalFilter"
          :aria-label="t('usage_filter_placeholder')"
          class="min-w-0 flex-1 sm:max-w-sm"
          :placeholder="t('usage_filter_placeholder')"
          icon="i-ph-magnifying-glass-bold"
        />
        <UButton
          :aria-label="t('usage_refresh')"
          size="sm"
          variant="ghost"
          class="ml-auto"
          :loading="refreshing"
          @click="
            () => {
              void refresh()
            }
          "
        >
          <UIcon name="i-ph-arrows-clockwise-bold" />
          <span class="hidden sm:inline">{{ t('usage_refresh') }}</span>
        </UButton>
      </div>

      <UiEmptyState
        v-if="error"
        flat
        icon="i-ph-warning-circle-bold"
        :title="t('usage_history_error')"
      >
        <UButton
          size="sm"
          variant="outline"
          color="neutral"
          icon="i-ph-arrows-clockwise-bold"
          :loading="refreshing"
          @click="
            () => {
              void refresh()
            }
          "
        >
          {{ t('usage_refresh') }}
        </UButton>
      </UiEmptyState>

      <!-- Table -->
      <UTable
        v-else
        v-model:sorting="sorting"
        :sorting-options="{ manualSorting: true }"
        :data="data?.items || []"
        :columns="columns"
        :loading="loading"
        loading-color="primary"
        loading-animation="carousel"
        :empty="loading ? ' ' : emptyState"
        class="flex-1"
      />

      <!-- Pagination -->
      <div
        v-if="!error && data?.items && data.items.length > 0"
        class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-default text-sm"
      >
        <div class="text-muted">
          {{
            t('usage_pagination_summary', {
              from: data.pagination.from,
              to: data.pagination.to,
              total: data.pagination.total
            })
          }}
        </div>
        <div class="flex gap-2">
          <UButton
            size="sm"
            variant="outline"
            color="neutral"
            :disabled="currentPage === 1"
            icon="i-ph-caret-left-bold"
            @click="
              () => {
                void goToPage(currentPage - 1)
              }
            "
          >
            {{ t('usage_previous') }}
          </UButton>
          <UButton
            size="sm"
            variant="outline"
            color="neutral"
            :disabled="currentPage === data.pagination.totalPages"
            trailing-icon="i-ph-caret-right-bold"
            @click="
              () => {
                void goToPage(currentPage + 1)
              }
            "
          >
            {{ t('usage_next') }}
          </UButton>
        </div>
      </div>
    </div>
  </component>
</template>

<script setup lang="ts">
  import { formatNumber as formatDecimal } from '~/utils/number-format'
  import { h, resolveComponent } from 'vue'
  import type { TableColumn } from '@nuxt/ui'
  import { useTranslate } from '@tolgee/vue'
  import { refDebounced } from '@vueuse/core'

  /** `hideTitle`: the page around it already has this heading. */
  defineProps<{ hideTitle?: boolean }>()

  const { t } = useTranslate('settings')
  const { operationName } = useOperationName()
  const { enumLabel } = useEnumLabel()
  const { formatDateTime } = useFormat()

  const UBadge = resolveComponent('UBadge')
  const UCard = resolveComponent('UCard')
  const UiFold = resolveComponent('UiFold')
  const UButton = resolveComponent('UButton')
  const UIcon = resolveComponent('UIcon')

  interface UsageItem {
    id: string
    operation: string
    model: string | null
    entityType: string | null
    entityId: string | null
    tokens: number | null
    cost: number | null
    duration: number | null
    retries: number | null
    success: boolean
    errorType: string | null
    createdAt: string
  }

  const router = useRouter()
  const refreshing = ref(false)
  const currentPage = ref(1)
  const pageSize = ref(20)
  const globalFilter = ref('')
  const search = refDebounced(globalFilter, 300)
  const sorting = ref([
    {
      id: 'createdAt',
      desc: true
    }
  ])

  const emptyState = computed(() => t.value('usage_history_empty'))

  // Search and order apply to the whole history, so the server does both.
  const query = computed(() => ({
    page: currentPage.value,
    pageSize: pageSize.value,
    search: search.value.trim() || undefined,
    sortBy: sorting.value[0]?.id,
    sortDir: sorting.value[0]?.desc ? 'desc' : 'asc'
  }))

  watch(
    [search, sorting],
    () => {
      currentPage.value = 1
    },
    // Before the request is made, so it asks for the first page only once.
    { flush: 'sync' }
  )

  const fetchPage = usePageFetch()
  const {
    data,
    pending,
    refreshing: isLoadingAgain,
    error,
    refresh: refreshData
  } = await usePageData<any>(
    () => `ai-usage-history:${JSON.stringify(query.value)}`,
    () => fetchPage('/api/analytics/llm-usage/history', { query: query.value })
  )

  const loading = computed(() => pending.value || isLoadingAgain.value)

  // A phone keeps operation (with the time below), status and the details button.
  const hiddenBelow = (breakpoint: 'sm' | 'md') => {
    const classes = breakpoint === 'sm' ? 'hidden sm:table-cell' : 'hidden md:table-cell'
    return { class: { th: classes, td: classes } }
  }

  const columns: TableColumn<UsageItem>[] = [
    {
      accessorKey: 'createdAt',
      meta: hiddenBelow('sm'),
      header: ({ column }) => {
        const isSorted = column.getIsSorted()
        return h(UButton, {
          color: 'neutral',
          variant: 'ghost',
          label: t.value('usage_col_timestamp'),
          icon: isSorted
            ? isSorted === 'asc'
              ? 'i-ph-arrow-up-bold'
              : 'i-ph-arrow-down-bold'
            : 'i-ph-arrows-down-up-bold',
          class: '-mx-2.5',
          onClick: () => column.toggleSorting(column.getIsSorted() === 'asc')
        })
      },
      cell: ({ row }) => {
        return h('div', { class: 'text-muted' }, formatDateTime(row.getValue('createdAt')))
      }
    },
    {
      accessorKey: 'operation',
      meta: { class: { td: 'whitespace-normal break-words' } },
      header: t.value('usage_col_operation'),
      cell: ({ row }) => {
        const item = row.original
        return h(
          'div',
          { class: 'space-y-1' },
          [
            h('div', { class: 'font-medium' }, operationName(item.operation)),
            h('div', { class: 'text-xs text-muted sm:hidden' }, formatDateTime(item.createdAt)),
            item.entityType
              ? h('div', { class: 'text-xs text-muted' }, enumLabel(item.entityType))
              : null
          ].filter(Boolean)
        )
      }
    },
    {
      accessorKey: 'model',
      meta: hiddenBelow('md'),
      header: t.value('usage_col_model'),
      cell: ({ row }) => {
        const model = row.getValue('model') as string | null
        const isFlash = model?.toLowerCase().includes('flash')
        return h(
          UBadge,
          {
            class: 'capitalize',
            variant: 'subtle',
            color: isFlash ? 'info' : 'secondary',
            size: 'xs'
          },
          () => (isFlash ? t.value('usage_model_flash') : t.value('billing_tier_pro'))
        )
      }
    },
    {
      accessorKey: 'tokens',
      meta: hiddenBelow('md'),
      header: ({ column }) => {
        const isSorted = column.getIsSorted()
        return h(
          'div',
          { class: 'text-right' },
          h(UButton, {
            color: 'neutral',
            variant: 'ghost',
            label: t.value('usage_col_tokens'),
            icon: isSorted
              ? isSorted === 'asc'
                ? 'i-ph-arrow-up-bold'
                : 'i-ph-arrow-down-bold'
              : 'i-ph-arrows-down-up-bold',
            class: '-mx-2.5',
            onClick: () => column.toggleSorting(column.getIsSorted() === 'asc')
          })
        )
      },
      cell: ({ row }) => {
        return h('div', { class: 'text-right text-muted' }, formatNumber(row.getValue('tokens')))
      }
    },
    {
      accessorKey: 'duration',
      meta: hiddenBelow('md'),
      header: ({ column }) => {
        const isSorted = column.getIsSorted()
        return h(
          'div',
          { class: 'text-right' },
          h(UButton, {
            color: 'neutral',
            variant: 'ghost',
            label: t.value('usage_col_duration'),
            icon: isSorted
              ? isSorted === 'asc'
                ? 'i-ph-arrow-up-bold'
                : 'i-ph-arrow-down-bold'
              : 'i-ph-arrows-down-up-bold',
            class: '-mx-2.5',
            onClick: () => column.toggleSorting(column.getIsSorted() === 'asc')
          })
        )
      },
      cell: ({ row }) => {
        const duration = row.getValue('duration') as number | null
        return h(
          'div',
          { class: 'text-right text-muted' },
          `${formatDecimal((duration ?? 0) / 1000, 2)} s`
        )
      }
    },
    {
      accessorKey: 'success',
      header: () => h('div', { class: 'text-center' }, t.value('usage_col_status')),
      cell: ({ row }) => {
        const success = row.getValue('success') as boolean
        return h(
          'div',
          { class: 'flex justify-center' },
          h(
            UBadge,
            {
              color: success ? 'success' : 'error',
              variant: 'subtle',
              size: 'xs'
            },
            () => (success ? t.value('usage_status_success') : t.value('usage_status_failed'))
          )
        )
      }
    },
    {
      id: 'actions',
      header: () => h('span', { class: 'sr-only' }, t.value('usage_col_actions')),
      cell: ({ row }) => {
        return h(
          'div',
          { class: 'flex justify-center' },
          h(UButton, {
            icon: 'i-ph-eye-bold',
            color: 'neutral',
            variant: 'ghost',
            size: 'xs',
            'aria-label': t.value('usage_action_view_details'),
            onClick: () => viewDetails(row.original.id)
          })
        )
      }
    }
  ]

  async function refresh() {
    refreshing.value = true
    await refreshData()
    refreshing.value = false
  }

  function goToPage(page: number) {
    currentPage.value = page
  }

  function viewDetails(id: string) {
    router.push(`/ai/logs/${id}`)
  }

  function formatNumber(num: number | null | undefined): string {
    if (!num || num === 0) return '0'
    if (num >= 1000000) {
      return formatDecimal(num / 1000000, 1) + 'M'
    } else if (num >= 1000) {
      return formatDecimal(num / 1000, 1) + 'K'
    }
    return formatDecimal(num)
  }
</script>
