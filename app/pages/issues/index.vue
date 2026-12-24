<script setup lang="ts">
  import { useDebounce } from '@vueuse/core'
  import { useTranslate } from '@tolgee/vue'
  import IssueFormModal from '~/components/issues/IssueFormModal.vue'
  import { mobileListCardUi, mobileStatCardUi } from '~/utils/mobile-surface-ui'

  const { t } = useTranslate('common')
  const tr = (key: string, fallback: string) => {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key)
    return translated === key ? fallback : translated
  }

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => tr('issues_header', 'Issues'),
    meta: [
      {
        name: 'description',
        content: () => tr('issues_meta_description', 'View and track your reported issues.')
      }
    ]
  })

  // State
  const page = ref(1)
  const limit = ref(10)
  const filterStatus = ref('ALL')
  const searchQuery = ref('')
  const debouncedSearch = useDebounce(searchQuery, 500)
  const showReportModal = ref(false)

  interface IssuesResponse {
    items: any[]
    total: number
    totalPages: number
    stats: { total: number; active: number; resolved: number }
  }

  // Fetching
  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: reportsData,
    pending,
    refresh
  } = (await useAsyncData<IssuesResponse>(
    'user-issues',
    () =>
      requestFetch('/api/issues', {
        query: {
          page: page.value,
          limit: limit.value,
          status: filterStatus.value === 'ALL' ? undefined : filterStatus.value,
          search: debouncedSearch.value
        }
      }),
    {
      watch: [page, filterStatus, debouncedSearch]
    }
  )) as any

  // Reset page on filter/search change
  watch([filterStatus, debouncedSearch], () => {
    page.value = 1
  })

  const statusOptions = computed(() => [
    { label: tr('issues_filter_all', 'All Status'), value: 'ALL' },
    { label: tr('issues_filter_open', 'Open'), value: 'OPEN' },
    { label: tr('issues_filter_in_progress', 'In Progress'), value: 'IN_PROGRESS' },
    { label: tr('issues_filter_need_info', 'Need Info'), value: 'NEED_MORE_INFO' },
    { label: tr('issues_filter_resolved', 'Resolved'), value: 'RESOLVED' },
    { label: tr('issues_filter_closed', 'Closed'), value: 'CLOSED' }
  ])

  const filteredReports = computed(() => reportsData.value?.items || [])

  // Summary stats from API
  const stats = computed(() => {
    return reportsData.value?.stats || { total: 0, active: 0, resolved: 0 }
  })

  const { formatDate, formatRelativeTime } = useFormat()

  function getStatusColor(status: string) {
    switch (status) {
      case 'OPEN':
        return 'error'
      case 'IN_PROGRESS':
        return 'warning'
      case 'NEED_MORE_INFO':
        return 'info'
      case 'RESOLVED':
        return 'success'
      case 'CLOSED':
        return 'neutral'
      default:
        return 'neutral'
    }
  }

  function getPriorityColor(priority: string) {
    switch (priority) {
      case 'URGENT':
        return 'error'
      case 'HIGH':
        return 'warning'
      case 'MEDIUM':
        return 'primary'
      case 'LOW':
        return 'neutral'
      default:
        return 'neutral'
    }
  }
</script>

<template>
  <UDashboardPanel id="user-issues">
    <template #header>
      <UDashboardNavbar :title="tr('issues_header', 'Issues')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <ClientOnly>
            <DashboardTriggerMonitorButton />
            <NotificationDropdown />
          </ClientOnly>
          <UButton
            color="primary"
            variant="solid"
            icon="i-heroicons-plus"
            size="sm"
            class="font-semibold"
            @click="
              () => {
                showReportModal = true
              }
            "
          >
            <span class="hidden sm:inline">{{ tr('issues_new_button', 'New Issue') }}</span>
            <span class="sm:hidden">{{ tr('issues_new_button_short', 'Add') }}</span>
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-0 sm:p-6 space-y-6 pb-24">
        <!-- Branding Header -->
        <div class="px-4 sm:px-0">
          <h1 class="text-2xl font-bold tracking-tight text-highlighted">
            {{ tr('issues_header', 'Issues') }}
          </h1>
          <p class="mt-1 text-sm text-muted">
            {{ tr('issues_description', 'Bug Tracking & Resolution Integrity') }}
          </p>
        </div>

        <!-- Summary Stats -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-0 sm:gap-4">
          <UCard :ui="mobileStatCardUi">
            <div class="flex items-center gap-3">
              <div class="p-2 bg-elevated rounded-lg">
                <UIcon name="i-heroicons-ticket" class="size-5 text-muted" />
              </div>
              <div>
                <p class="text-xs font-medium text-muted">
                  {{ tr('issues_total_label', 'Total Issues') }}
                </p>
                <p class="text-xl font-bold">{{ stats.total }}</p>
              </div>
            </div>
          </UCard>
          <UCard :ui="mobileStatCardUi">
            <div class="flex items-center gap-3">
              <div class="p-2 bg-warning-50 dark:bg-warning-900/20 rounded-lg">
                <UIcon name="i-heroicons-clock" class="size-5 text-warning-500" />
              </div>
              <div>
                <p class="text-xs font-medium text-muted">
                  {{ tr('issues_active_label', 'Active Issues') }}
                </p>
                <p class="text-xl font-bold">{{ stats.active }}</p>
              </div>
            </div>
          </UCard>
          <UCard :ui="mobileStatCardUi">
            <div class="flex items-center gap-3">
              <div class="p-2 bg-success-50 dark:bg-success-900/20 rounded-lg">
                <UIcon name="i-heroicons-check-circle" class="size-5 text-success-500" />
              </div>
              <div>
                <p class="text-xs font-medium text-muted">
                  {{ tr('issues_resolved_label', 'Resolved') }}
                </p>
                <p class="text-xl font-bold text-success-600 dark:text-success-400">
                  {{ stats.resolved }}
                </p>
              </div>
            </div>
          </UCard>
        </div>

        <!-- Toolbar -->
        <UDashboardToolbar class="p-0 border-none px-4 sm:px-0">
          <template #left>
            <USelect
              v-model="filterStatus"
              :items="statusOptions"
              size="sm"
              class="w-40"
              color="neutral"
              variant="outline"
              :aria-label="tr('issues_filter_status', 'Filter issues by status')"
            />
          </template>
          <template #right>
            <UInput
              v-model="searchQuery"
              icon="i-heroicons-magnifying-glass"
              :placeholder="tr('issues_search_placeholder', 'Search issues...')"
              size="sm"
              class="w-64"
            >
              <template v-if="searchQuery" #trailing>
                <UButton
                  color="neutral"
                  variant="ghost"
                  icon="i-heroicons-x-mark"
                  size="xs"
                  :aria-label="tr('issues_clear_search', 'Clear search')"
                  @click="
                    () => {
                      searchQuery = ''
                    }
                  "
                />
              </template>
            </UInput>
          </template>
        </UDashboardToolbar>

        <!-- Tickets Grid -->
        <div v-if="pending">
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-0 sm:gap-6">
            <USkeleton v-for="i in 4" :key="i" class="h-48 w-full rounded-none sm:rounded-xl" />
          </div>
        </div>

        <div
          v-else-if="!filteredReports.length"
          class="py-24 text-center bg-default rounded-none sm:rounded-xl border-y sm:border border-dashed border-default"
        >
          <UIcon
            name="i-heroicons-ticket"
            class="w-12 h-12 text-gray-200 dark:text-gray-800 mx-auto mb-4"
          />
          <h2 class="text-lg font-semibold text-highlighted">
            {{ tr('issues_empty_title', 'No issues found') }}
          </h2>
          <p class="text-muted mt-2">
            {{ tr('issues_empty_desc', 'Adjust your filters or report a new issue.') }}
          </p>
        </div>

        <div v-else class="space-y-6">
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-0 sm:gap-6">
            <UCard
              v-for="report in filteredReports"
              :key="report.id"
              class="flex flex-col relative group hover:ring-2 hover:ring-primary-500/50 transition-all cursor-pointer"
              :ui="{
                ...mobileListCardUi,
                body: 'flex-1 flex flex-col p-4 sm:p-5',
                header: 'p-4 sm:p-5 pb-0 sm:pb-0'
              }"
              @click="
                () => {
                  void navigateTo(`/issues/${report.id}`)
                }
              "
            >
              <template #header>
                <div class="flex items-center justify-between mb-2">
                  <div class="flex items-center gap-2">
                    <UBadge :color="getStatusColor(report.status)" variant="subtle" size="xs">
                      {{ enumLabel(report.status) }}
                    </UBadge>
                    <UBadge
                      :color="getPriorityColor(report.priority || 'MEDIUM')"
                      variant="outline"
                      size="xs"
                    >
                      {{ enumLabel(report.priority || 'MEDIUM') }}
                    </UBadge>
                  </div>
                  <p class="text-2xs text-muted">
                    {{ formatRelativeTime(report.createdAt) }}
                  </p>
                </div>
                <h3
                  class="text-base font-semibold text-highlighted group-hover:text-primary-500 transition-colors line-clamp-2"
                  :title="report.title"
                >
                  {{ report.title }}
                </h3>
              </template>

              <div class="flex-1">
                <p class="text-xs text-toned line-clamp-3 mb-4">
                  {{ report.description }}
                </p>
              </div>

              <div class="mt-auto pt-4 border-t border-default space-y-3">
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-4 text-xs font-medium text-muted">
                    <span class="flex items-center gap-1.5">
                      <UIcon name="i-heroicons-calendar" class="size-3.5" />
                      {{ formatDate(report.createdAt, 'MMM d, yyyy') }}
                    </span>
                  </div>
                  <div class="text-right">
                    <template v-if="report.comments?.length">
                      <UBadge
                        :color="report.comments[0].isAdmin ? 'neutral' : 'primary'"
                        variant="soft"
                        size="xs"
                        class="flex items-center gap-1"
                      >
                        <UIcon
                          :name="
                            report.comments[0].isAdmin
                              ? 'i-heroicons-user-circle'
                              : 'i-heroicons-chat-bubble-left'
                          "
                        />
                        {{
                          report.comments[0].isAdmin
                            ? tr('issues_support_badge', 'Support')
                            : tr('issues_user_badge', 'User')
                        }}
                      </UBadge>
                      <p class="text-2xs text-muted mt-0.5">
                        {{ formatRelativeTime(report.comments[0].createdAt) }}
                      </p>
                    </template>
                    <template v-else>
                      <span class="text-2xs text-muted block mt-1">
                        {{ tr('issues_no_replies', 'No replies') }}
                      </span>
                    </template>
                  </div>
                </div>
              </div>
            </UCard>
          </div>

          <!-- Pagination -->
          <div
            v-if="reportsData && reportsData.totalPages > 1"
            class="flex justify-center mt-8 px-4 sm:px-0"
          >
            <UPagination v-model:page="page" :items-per-page="limit" :total="reportsData.total" />
          </div>
        </div>
      </div>

      <IssueFormModal v-model:open="showReportModal" @success="refresh" />
    </template>
  </UDashboardPanel>
</template>
