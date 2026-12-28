<script setup lang="ts">
  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const route = useRoute()
  const id = computed(() => String(route.params.id || ''))

  interface LlmUsage {
    id: string
    success: boolean
    createdAt: string
    model: string
    provider: string
    operation: string
    modelType: string | null
    totalTokens: number | null
    promptTokens: number | null
    completionTokens: number | null
    estimatedCost: number | null
    durationMs: number | null
    retryCount: number
    entityType: string | null
    entityId: string | null
    errorType: string | null
    errorMessage: string | null
    promptFull: string | null
    promptPreview: string | null
    responseFull: string | null
    responsePreview: string | null
    feedback: string | null
    feedbackText: string | null
    user?: {
      id: string
      name: string | null
      email: string
      image: string | null
    }
  }

  const { formatDateTime } = useFormat()
  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const { data, pending } = (await useAsyncData<LlmUsage>(
    () => `admin-llm-log-${id.value}`,
    () => requestFetch(`/api/admin/stats/llm/${id.value}`),
    { watch: [id] }
  )) as any

  function formatNumber(num: number | null | undefined): string {
    if (!num || num === 0) return '0'
    return num.toLocaleString()
  }

  function formatOperation(op: string): string {
    return op
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

  useHead({
    title: computed(() =>
      data.value ? `Admin: AI Log ${formatOperation(data.value.operation)}` : 'AI Log Detail'
    )
  })
</script>

<template>
  <UDashboardPanel
    ><template #header
      ><UDashboardNavbar title="AI Usage Detail (Admin)"
        ><template #leading>
          <UButton
            aria-label="Back"
            to="/admin/stats/llm"
            icon="i-ph-arrow-left-bold"
            color="neutral"
            variant="ghost" /></template
        ><template v-if="data?.user" #right>
          <span class="text-xs text-muted">Requested by:</span>
          <UButton :to="`/admin/users/${data.user.id}`" color="neutral" variant="ghost" class="p-1">
            <div class="flex items-center gap-2">
              <UAvatar :src="data.user.image || undefined" :alt="data.user.name || ''" size="xs" />
              <span class="text-sm font-medium">{{ data.user.name || data.user.email }}</span>
            </div>
          </UButton></template
        ></UDashboardNavbar
      ></template
    >

    <template #body
      ><div class="space-y-6">
        <div v-if="pending" class="flex items-center justify-center p-12">
          <UIcon name="i-ph-circle-notch-bold" class="animate-spin h-8 w-8 text-muted" />
        </div>

        <template v-else-if="data">
          <!-- Main Stats Card -->
          <UCard>
            <template #header>
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-3">
                  <UIcon
                    :name="data.success ? 'i-ph-check-circle-bold' : 'i-ph-x-circle-bold'"
                    :class="data.success ? 'text-success' : 'text-error'"
                    class="w-6 h-6"
                  />
                  <div>
                    <h2 class="text-xl font-semibold">{{ formatOperation(data.operation) }}</h2>
                    <p class="text-sm text-muted">
                      {{ formatDateTime(data.createdAt) }}
                    </p>
                  </div>
                </div>
                <UBadge :color="data.success ? 'success' : 'error'" variant="subtle">
                  {{ data.success ? 'Success' : 'Failed' }}
                </UBadge>
              </div>
            </template>

            <div class="grid grid-cols-1 md:grid-cols-4 gap-6">
              <div>
                <div class="text-xs font-medium text-muted mb-1">Model</div>
                <div class="font-semibold">{{ data.model }}</div>
                <UBadge v-if="data.modelType" color="neutral" size="xs" class="mt-1">{{
                  data.modelType
                }}</UBadge>
              </div>

              <div>
                <div class="text-xs font-medium text-muted mb-1">Tokens</div>
                <div class="font-semibold">{{ formatNumber(data.totalTokens) }}</div>
                <div class="text-xs text-muted">
                  {{ data.promptTokens }} in / {{ data.completionTokens }} out
                </div>
              </div>

              <div>
                <div class="text-xs font-medium text-muted mb-1">Cost</div>
                <div class="font-semibold font-mono text-highlighted">
                  ${{ (data.estimatedCost || 0).toFixed(5) }}
                </div>
              </div>

              <div>
                <div class="text-xs font-medium text-muted mb-1">Duration</div>
                <div class="font-semibold">{{ ((data.durationMs || 0) / 1000).toFixed(2) }}s</div>
                <div v-if="data.retryCount > 0" class="text-xs text-warning">
                  {{ data.retryCount }} retries
                </div>
              </div>
            </div>
          </UCard>

          <!-- Error Details (if failed) -->
          <UCard v-if="!data.success" class="border-error/30">
            <template #header>
              <div class="flex items-center gap-2 text-error">
                <UIcon name="i-ph-warning-bold" class="w-5 h-5" />
                <h2 class="text-lg font-semibold">Error Details</h2>
              </div>
            </template>
            <div class="space-y-4">
              <div>
                <div class="text-xs font-medium text-muted mb-1">Error Type</div>
                <UBadge color="error" variant="soft">{{ data.errorType || 'Unknown' }}</UBadge>
              </div>
              <div>
                <div class="text-xs font-medium text-muted mb-1">Message</div>
                <pre
                  class="text-sm bg-default p-4 rounded border border-error/30 whitespace-pre-wrap font-mono text-error"
                  >{{ data.errorMessage }}</pre>
              </div>
            </div>
          </UCard>

          <!-- Prompt Content -->
          <UCard>
            <template #header>
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-chat-bold" class="w-5 h-5 text-muted" />
                <h2 class="text-lg font-semibold">Prompt</h2>
              </div>
            </template>
            <div class="bg-muted p-4 rounded-lg overflow-x-auto">
              <pre class="text-sm whitespace-pre-wrap font-sans text-toned">{{
                data.promptFull || data.promptPreview
              }}</pre>
            </div>
            <p v-if="!data.promptFull && data.promptPreview" class="mt-2 text-xs text-warning">
              Showing preview only (500 chars).
            </p>
          </UCard>

          <!-- Response Content -->
          <UCard>
            <template #header>
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-chat-circle-dots-bold" class="w-5 h-5 text-muted" />
                <h2 class="text-lg font-semibold">AI Response</h2>
              </div>
            </template>
            <div class="bg-muted p-4 rounded-lg overflow-x-auto">
              <pre class="text-sm whitespace-pre-wrap font-sans text-toned">{{
                data.responseFull || data.responsePreview
              }}</pre>
            </div>
            <p v-if="!data.responseFull && data.responsePreview" class="mt-2 text-xs text-warning">
              Showing preview only (500 chars).
            </p>
          </UCard>

          <!-- Feedback -->
          <UCard v-if="data.feedback">
            <template #header>
              <h3 class="font-semibold">User Feedback</h3>
            </template>
            <div class="flex items-start gap-4">
              <UIcon
                :name="
                  data.feedback === 'THUMBS_UP' ? 'i-ph-thumbs-up-bold' : 'i-ph-thumbs-down-bold'
                "
                :class="data.feedback === 'THUMBS_UP' ? 'text-success' : 'text-error'"
                class="w-6 h-6 mt-1"
              />
              <div>
                <div class="font-medium text-sm capitalize">
                  {{ data.feedback.toLowerCase().replace('_', ' ') }}
                </div>
                <p v-if="data.feedbackText" class="text-sm text-toned mt-1">
                  "{{ data.feedbackText }}"
                </p>
              </div>
            </div>
          </UCard>
        </template>

        <UCard v-else>
          <div class="text-center py-12">
            <p class="text-muted">AI log record not found.</p>
          </div>
        </UCard>
      </div></template
    ></UDashboardPanel
  >
</template>
