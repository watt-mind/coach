<script setup lang="ts">
  import { refDebounced } from '@vueuse/core'

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  useHead({
    title: 'AI Failed Requests'
  })

  const { formatDate, formatTime } = useFormat()
  // Options for filters
  const feedbackOptions = [
    { label: 'All Feedback', value: 'ANY' },
    { label: 'Thumbs Up', value: 'THUMBS_UP' },
    { label: 'Thumbs Down', value: 'THUMBS_DOWN' },
    { label: 'With Comment', value: 'COMMENT' }
  ]

  // Query Params State
  const page = ref(1)
  const limit = ref(20)
  const search = ref('')
  const feedback = ref(feedbackOptions[0])
  const operation = ref({ label: 'All Operations', value: '' })
  const model = ref({ label: 'All Models', value: '' })
  const userId = ref('')

  // Debounce search
  const searchDebounced = refDebounced(search, 500)

  watch(
    [searchDebounced, feedback, operation, model, userId],
    () => {
      page.value = 1
    },
    { flush: 'sync' }
  )

  // Fetch Data - strictly failures
  const { data, pending, error, refresh } = await useFetch('/api/admin/ai/logs', {
    query: computed(() => ({
      page: page.value,
      limit: limit.value,
      search: searchDebounced.value,
      feedback: feedback.value?.value === 'ANY' ? undefined : feedback.value?.value,
      operation: operation.value?.value || undefined,
      model: model.value?.value || undefined,
      status: 'failure',
      userId: userId.value || undefined
    })),
    watch: [page, limit, searchDebounced, feedback, operation, model, userId]
  })

  const operationOptions = computed(() => {
    const ops = data.value?.filters?.operations || []
    return [
      { label: 'All Operations', value: '' },
      ...ops.map((op) => ({ label: op.replace(/_/g, ' '), value: op }))
    ]
  })

  const modelOptions = computed(() => {
    const models = data.value?.filters?.models || []
    return [{ label: 'All Models', value: '' }, ...models.map((m) => ({ label: m, value: m }))]
  })

  // Table Columns
  const columns = [
    { key: 'createdAt', label: 'Time' },
    { key: 'user', label: 'User' },
    { key: 'operation', label: 'Operation' },
    { key: 'model', label: 'Model' },
    { key: 'error', label: 'Error' },
    { key: 'cost', label: 'Cost/Tokens' },
    { key: 'actions' }
  ]

  // Expand Row for details
  const expandedRows = ref<Set<string>>(new Set())
  const toggleExpand = (id: string) => {
    if (expandedRows.value.has(id)) {
      expandedRows.value.delete(id)
    } else {
      expandedRows.value.add(id)
    }
  }

  // Reset Filters
  const resetFilters = () => {
    search.value = ''
    feedback.value = feedbackOptions[0]!
    operation.value = { label: 'All Operations', value: '' }
    model.value = { label: 'All Models', value: '' }
    userId.value = ''
    page.value = 1
  }
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="`AI Failed Requests (${data?.pagination.total || 0})`">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            aria-label="Refresh"
            icon="i-ph-arrows-clockwise-bold"
            color="neutral"
            variant="ghost"
            :loading="pending"
            @click="() => refresh()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div>
        <UDashboardToolbar class="mb-4">
          <template #left>
            <div class="flex flex-wrap gap-4">
              <UInput
                v-model="search"
                icon="i-ph-magnifying-glass-bold"
                placeholder="Search errors..."
                class="w-64"
              />

              <USelectMenu
                v-model="operation"
                :items="operationOptions"
                placeholder="Operation"
                class="w-48"
              />

              <USelectMenu v-model="model" :items="modelOptions" placeholder="Model" class="w-48" />

              <UButton
                v-if="search || operation?.value || model?.value"
                icon="i-ph-x-bold"
                color="neutral"
                variant="ghost"
                size="xs"
                @click="
                  () => {
                    void resetFilters()
                  }
                "
              >
                Clear
              </UButton>
            </div>
          </template>
        </UDashboardToolbar>

        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-default">
              <thead class="bg-muted">
                <tr>
                  <th
                    v-for="col in columns"
                    :key="col.key"
                    class="px-4 py-3 text-left text-xs font-medium text-muted"
                    :class="{
                      'text-right': col.key === 'cost' || col.key === 'actions'
                    }"
                  >
                    {{ col.label }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <template v-for="log in data?.logs" :key="log.id">
                  <tr
                    class="hover:bg-muted transition-colors cursor-pointer"
                    @click="
                      () => {
                        void toggleExpand(log.id)
                      }
                    "
                  >
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                      <div class="flex flex-col">
                        <span>{{ formatDate(log.createdAt) }}</span>
                        <span class="text-xs">{{ formatTime(log.createdAt) }}</span>
                      </div>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap">
                      <div class="flex items-center gap-2">
                        <UAvatar
                          :src="log.user?.image || undefined"
                          :alt="log.user?.name || log.user?.email"
                          size="xs"
                        />
                        <div class="flex flex-col">
                          <span class="text-sm font-medium text-highlighted">{{
                            log.user?.name || 'Unknown'
                          }}</span>
                          <span class="text-xs text-muted">{{ log.user?.email }}</span>
                        </div>
                      </div>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap">
                      <UBadge color="neutral" variant="soft" size="xs" class="capitalize">
                        {{ log.operation.replace(/_/g, ' ') }}
                      </UBadge>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-xs font-mono text-muted">
                      {{ log.model }}
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap">
                      <div class="flex flex-col max-w-xs overflow-hidden">
                        <span class="text-xs font-semibold text-error truncate">{{
                          log.errorType
                        }}</span>
                        <span class="text-xs text-muted truncate">{{ log.errorMessage }}</span>
                      </div>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-right">
                      <div class="flex flex-col items-end">
                        <span class="font-mono font-medium text-highlighted">
                          ${{ (log.estimatedCost || 0).toFixed(5) }}
                        </span>
                        <span class="text-xs text-muted font-mono">
                          {{ log.totalTokens?.toLocaleString() || 0 }} toks
                        </span>
                      </div>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-right">
                      <UButton
                        aria-label="Show or hide details"
                        :icon="
                          expandedRows.has(log.id) ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'
                        "
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        @click.stop="toggleExpand(log.id)"
                      />
                    </td>
                  </tr>
                  <!-- Details Row -->
                  <tr v-if="expandedRows.has(log.id)" class="bg-muted">
                    <td colspan="7" class="p-4">
                      <div class="space-y-4">
                        <div class="bg-error/10 p-4 rounded-lg border border-error/30">
                          <h4 class="font-semibold text-error text-sm mb-1 tracking-tight">
                            Full Error Message
                          </h4>
                          <pre class="whitespace-pre-wrap text-xs font-mono text-error">{{
                            log.errorMessage
                          }}</pre>
                        </div>

                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                          <div>
                            <h4 class="font-semibold mb-2 text-toned">Request Context</h4>
                            <dl class="space-y-1">
                              <div class="flex justify-between">
                                <dt class="text-muted">Operation:</dt>
                                <dd class="capitalize">{{ log.operation.replace(/_/g, ' ') }}</dd>
                              </div>
                              <div class="flex justify-between">
                                <dt class="text-muted">Model:</dt>
                                <dd class="font-mono">{{ log.model }}</dd>
                              </div>
                              <div class="flex justify-between">
                                <dt class="text-muted">Duration:</dt>
                                <dd class="font-mono">{{ log.durationMs }}ms</dd>
                              </div>
                              <div class="flex justify-between">
                                <dt class="text-muted">Log ID:</dt>
                                <dd class="font-mono text-xs">{{ log.id }}</dd>
                              </div>
                            </dl>
                          </div>
                        </div>

                        <div class="flex justify-end gap-2">
                          <UButton
                            :to="`/admin/llm/logs/${log.id}`"
                            label="View Full Log Trace"
                            color="primary"
                            variant="soft"
                            size="xs"
                            icon="i-ph-arrow-square-out-bold"
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                </template>

                <tr v-if="error">
                  <td colspan="7" class="p-8 text-center">
                    {{ $t({ key: 'error_page_failed_title', ns: 'common' }) }}
                    <UButton
                      color="neutral"
                      variant="outline"
                      :loading="pending"
                      @click="() => refresh()"
                      >{{ $t({ key: 'retry', ns: 'common' }) }}</UButton
                    >
                  </td>
                </tr>
                <tr v-else-if="!data?.logs.length && !pending">
                  <td colspan="7" class="p-8 text-center text-muted">
                    <UIcon
                      name="i-ph-magnifying-glass-bold"
                      class="w-8 h-8 mx-auto mb-2 text-muted"
                    />
                    No failed requests found.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="flex justify-end mt-4">
          <UPagination
            v-model:page="page"
            :items-per-page="limit"
            :total="data?.pagination.total || 0"
          />
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
