<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Queue Status">
        <template #leading><UDashboardSidebarCollapse /></template>
        <template #right>
          <UButton
            icon="i-ph-arrows-clockwise-bold"
            color="neutral"
            variant="ghost"
            :loading="pending"
            @click="() => refresh()"
          >
            Refresh
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6">
        <div v-if="pending && !data" class="space-y-4">
          <USkeleton class="h-40 w-full" />
          <USkeleton class="h-40 w-full" />
        </div>

        <div v-else class="grid gap-6 md:grid-cols-2 lg:grid-cols-2">
          <UCard v-for="queue in data?.queues as any[]" :key="queue.name">
            <template #header>
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-2">
                  <UIcon name="i-ph-queue-bold" class="w-5 h-5 text-muted" />
                  <h3 class="font-semibold text-highlighted">{{ queue.name }}</h3>
                </div>
                <UBadge :color="queue.isPaused ? 'error' : 'success'" variant="subtle">
                  {{ queue.isPaused ? 'Paused' : 'Running' }}
                </UBadge>
              </div>
            </template>

            <div class="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <div class="flex flex-col">
                <span class="text-xs text-muted font-medium">Waiting</span>
                <span class="text-2xl font-semibold text-highlighted">{{
                  queue.counts.waiting
                }}</span>
              </div>
              <div class="flex flex-col">
                <span class="text-xs text-muted font-medium">Active</span>
                <span class="text-2xl font-semibold text-highlighted">{{
                  queue.counts.active
                }}</span>
              </div>
              <div class="flex flex-col">
                <span class="text-xs text-muted font-medium">Workers</span>
                <span class="text-2xl font-semibold text-highlighted">{{ queue.workers }}</span>
              </div>
              <div class="flex flex-col">
                <span class="text-xs text-muted font-medium">Completed</span>
                <span class="text-2xl font-semibold text-highlighted">{{
                  queue.counts.completed
                }}</span>
              </div>
              <div class="flex flex-col">
                <span class="text-xs text-muted font-medium">Failed</span>
                <span
                  class="text-2xl font-semibold"
                  :class="queue.counts.failed > 0 ? 'text-error' : 'text-highlighted'"
                  >{{ queue.counts.failed }}</span
                >
              </div>
              <div class="flex flex-col">
                <span class="text-xs text-muted font-medium">Delayed</span>
                <span class="text-2xl font-semibold text-highlighted">{{
                  queue.counts.delayed
                }}</span>
              </div>
            </div>
          </UCard>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  useHead({
    title: 'Queue Status - Admin'
  })

  const { data, pending, refresh } = await useFetch('/api/admin/queues/status', {
    // Refresh every 10 seconds automatically
    // server: false // Can disable server-side fetch if preferred for dashboard-only data
  })

  // Auto-refresh interval
  const timer = ref<NodeJS.Timeout | null>(null)

  onMounted(() => {
    timer.value = setInterval(() => {
      refresh()
    }, 10000)
  })

  onUnmounted(() => {
    if (timer.value) clearInterval(timer.value)
  })
</script>
