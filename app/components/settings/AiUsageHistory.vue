<template>
  <UCard>
    <template v-if="!hideTitle" #header>
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <UIcon name="i-ph-clock-bold" class="w-5 h-5 text-primary" />
          <h2 class="text-lg font-semibold text-highlighted">{{ t('usage_history_header') }}</h2>
        </div>
        <UButton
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
          {{ t('usage_refresh') }}
        </UButton>
      </div>
    </template>

    <div class="flex flex-col flex-1 w-full">
      <!-- Filters -->
      <div class="flex items-center gap-2 px-4 py-3.5 border-b border-accented">
        <UInput
          v-model="globalFilter"
          :aria-label="t('usage_filter_placeholder')"
          class="max-w-sm min-w-[12ch]"
          :placeholder="t('usage_filter_placeholder')"
          icon="i-ph-magnifying-glass-bold"
        />
        <UButton
          v-if="hideTitle"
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
          {{ t('usage_refresh') }}
        </UButton>
      </div>

      <!-- Table -->
      <UTable
        ref="table"
        v-model:global-filter="globalFilter"
        v-model:sorting="sorting"
        :data="data?.items || []"
        :columns="columns"
        :loading="loading"
        loading-color="primary"
        loading-animation="carousel"
        :empty="emptyState"
        class="flex-1"
      />

      <!-- Pagination -->
      <div
        v-if="data?.items && data.items.length > 0"
        class="flex items-center justify-between px-4 py-3.5 border-t border-accented text-sm"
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
  </UCard>
</template>

<script setup lang="ts">
  import { h, resolveComponent } from 'vue'
  import type { TableColumn } from '@nuxt/ui'
  import { useTranslate } from '@tolgee/vue'

  /** `hideTitle`: the page around it already has this heading. */
  defineProps<{ hideTitle?: boolean }>()

  const { t } = useTranslate('settings')
  const { operationName } = useOperationName()
  const { formatDateTime } = useFormat()

  const UBadge = resolveComponent('UBadge')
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
  const sorting = ref([
    {
      id: 'createdAt',
      desc: true
    }
  ])
  const table = useTemplateRef('table')

  const emptyState = computed(() => t.value('usage_history_empty'))

  const {
    data,
    status,
    refresh: refreshData
  } = await useFetch('/api/analytics/llm-usage/history', {
    query: computed(() => ({
      page: currentPage.value,
      pageSize: pageSize.value
    })),
    immediate: true,
    server: false,
    watch: [currentPage]
  })

  const loading = computed(() => status.value === 'pending')

  const columns: TableColumn<UsageItem>[] = [
    {
      accessorKey: 'createdAt',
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
      header: t.value('usage_col_operation'),
      cell: ({ row }) => {
        const item = row.original
        return h(
          'div',
          { class: 'space-y-1' },
          [
            h('div', { class: 'font-medium' }, operationName(item.operation)),
            item.entityType ? h('div', { class: 'text-xs text-muted' }, item.entityType) : null
          ].filter(Boolean)
        )
      }
    },
    {
      accessorKey: 'model',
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
          `${((duration ?? 0) / 1000).toFixed(2)}s`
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
      header: () => h('div', { class: 'text-center' }, t.value('usage_col_actions')),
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
      return (num / 1000000).toFixed(1) + 'M'
    } else if (num >= 1000) {
      return (num / 1000).toFixed(1) + 'K'
    }
    return num.toString()
  }
</script>
