<script setup lang="ts">
  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const showAll = ref(false)
  const {
    data: stats,
    pending,
    refresh
  } = await useFetch('/api/admin/stats/llm/quotas', {
    query: computed(() => ({ all: showAll.value }))
  })

  useHead({
    title: 'LLM Quota Monitoring'
  })

  const getUsageColor = (used: number, limit: number) => {
    const ratio = used / limit
    if (ratio >= 1) return 'error'
    if (ratio >= 0.8) return 'warning'
    return 'success'
  }
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="LLM Quota Monitoring">
        <template #leading>
          <UButton
            aria-label="Back"
            to="/admin/stats/llm"
            icon="i-ph-arrow-left-bold"
            color="neutral"
            variant="ghost"
          />
        </template>
        <template #trailing>
          <UButton
            :label="showAll ? 'Show Only Near Limits' : 'Show All Active Usage'"
            :icon="showAll ? 'i-ph-funnel-x-bold' : 'i-ph-funnel-bold'"
            variant="ghost"
            color="neutral"
            @click="
              () => {
                showAll = !showAll
              }
            "
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6">
        <div v-if="pending" class="flex items-center justify-center p-12">
          <UIcon name="i-ph-circle-notch-bold" class="animate-spin h-8 w-8 text-muted" />
        </div>

        <template v-else>
          <div v-if="!stats?.nearLimits?.length" class="text-center py-12">
            <UIcon name="i-ph-check-circle-bold" class="w-12 h-12 text-success mx-auto mb-4" />
            <h3 class="text-lg font-medium">All clear!</h3>
            <p class="text-muted">No users are currently nearing their LLM quotas.</p>
          </div>

          <div v-else class="space-y-8">
            <div
              v-for="group in stats.nearLimits"
              :key="`${group.tier}-${group.operation}`"
              class="space-y-4"
            >
              <div class="flex items-center justify-between border-b border-default pb-2">
                <div class="flex items-center gap-3">
                  <UBadge
                    :color="
                      group.tier === 'PRO'
                        ? 'primary'
                        : group.tier === 'SUPPORTER'
                          ? 'info'
                          : 'neutral'
                    "
                    variant="soft"
                  >
                    {{ group.tier }}
                  </UBadge>
                  <h3 class="text-lg font-semibold capitalize">
                    {{ group.operation.replace(/_/g, ' ') }}
                  </h3>
                </div>
                <div class="text-sm text-muted">
                  Limit: <span class="font-mono">{{ group.limit }}</span> per
                  <span class="font-mono">{{ group.window }}</span>
                </div>
              </div>

              <div class="overflow-x-auto">
                <table class="min-w-full divide-y divide-default">
                  <thead>
                    <tr class="text-left text-xs text-muted">
                      <th class="py-3 px-4">User</th>
                      <th class="py-3 px-4 text-center">Usage</th>
                      <th class="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-default">
                    <tr v-for="user in group.users" :key="user.userId" class="hover:bg-muted">
                      <td class="py-3 px-4">
                        <div class="font-medium text-highlighted">
                          {{ user.name || 'Unknown' }}
                        </div>
                        <div class="text-xs text-muted">{{ user.email }}</div>
                      </td>
                      <td class="py-3 px-4">
                        <div class="flex flex-col gap-1 items-center">
                          <div class="w-32 bg-accented rounded-full h-2 overflow-hidden">
                            <div
                              class="h-full rounded-full"
                              :class="{
                                'bg-data-red': user.used / group.limit >= 1,
                                'bg-data-amber':
                                  user.used / group.limit >= 0.8 && user.used / group.limit < 1,
                                'bg-data-green': user.used / group.limit < 0.8
                              }"
                              :style="{
                                width: `${Math.min(100, (user.used / group.limit) * 100)}%`
                              }"
                            ></div>
                          </div>
                          <span
                            class="text-xs font-mono font-semibold"
                            :class="`text-${getUsageColor(user.used, group.limit)}-500`"
                          >
                            {{ user.used }} / {{ group.limit }}
                          </span>
                        </div>
                      </td>
                      <td class="py-3 px-4 text-right">
                        <UButton
                          aria-label="View"
                          :to="`/admin/users/${user.userId}`"
                          icon="i-ph-user-bold"
                          variant="ghost"
                          color="neutral"
                          size="xs"
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
