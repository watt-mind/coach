<script setup lang="ts">
  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const route = useRoute()
  const { formatDate, formatDateTime } = useFormat()
  const appId = computed(() => String(route.params.id || ''))
  const page = ref(1)
  const limit = 50

  watch(appId, () => {
    page.value = 1
  })

  const { data, pending, error } = await useFetch(() => `/api/admin/oauth/apps/${appId.value}`, {
    key: () => `admin-oauth-app-${appId.value}-${page.value}`,
    query: {
      page,
      limit
    },
    watch: [page]
  })

  useHead({
    title: computed(() => `OAuth App: ${data.value?.app.name || 'Loading...'}`)
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="data?.app.name || 'OAuth Application'">
        <template #leading>
          <UButton
            aria-label="Back"
            to="/admin/stats/developers"
            icon="i-ph-arrow-left-bold"
            color="neutral"
            variant="ghost"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="pending" class="flex items-center justify-center p-12">
        <UIcon name="i-ph-circle-notch-bold" class="animate-spin h-8 w-8 text-muted" />
      </div>

      <div v-else-if="error" class="p-12 text-center">
        <UIcon name="i-ph-warning-circle-bold" class="h-12 w-12 text-error mx-auto mb-4" />
        <h2 class="text-xl font-semibold text-highlighted">Failed to load application</h2>
        <p class="text-muted mt-2">
          {{ error.statusMessage || 'An unexpected error occurred' }}
        </p>
        <UButton to="/admin/stats/developers" class="mt-6">Back to Developers</UButton>
      </div>

      <div v-else-if="data" class="space-y-6">
        <!-- App Details Header -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <UCard class="lg:col-span-2">
            <template #header>
              <div class="flex items-center justify-between">
                <h3 class="font-semibold text-lg">Application Details</h3>
                <div class="flex gap-2">
                  <UBadge v-if="data.app.isOfficial" color="info" variant="soft">Official</UBadge>
                  <UBadge v-if="data.app.isTrusted" color="success" variant="soft">Trusted</UBadge>
                  <UBadge :color="data.app.isPublic ? 'primary' : 'neutral'" variant="soft">
                    {{ data.app.isPublic ? 'Public' : 'Private' }}
                  </UBadge>
                </div>
              </div>
            </template>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-y-6 gap-x-12">
              <div class="space-y-4">
                <div>
                  <div class="text-xs font-medium text-muted">App ID</div>
                  <div class="text-sm font-mono bg-elevated px-2 py-1 rounded mt-1 select-all">
                    {{ data.app.id }}
                  </div>
                </div>
                <div>
                  <div class="text-xs font-medium text-muted">Client ID</div>
                  <div class="text-sm font-mono bg-elevated px-2 py-1 rounded mt-1 select-all">
                    {{ data.app.clientId }}
                  </div>
                </div>
                <div>
                  <div class="text-xs font-medium text-muted">Source Name</div>
                  <div class="text-sm text-highlighted mt-1">
                    {{ data.app.sourceName || 'Not set' }}
                  </div>
                </div>
                <div>
                  <div class="text-xs font-medium text-muted">Description</div>
                  <div class="text-sm text-highlighted mt-1">
                    {{ data.app.description || 'No description provided' }}
                  </div>
                </div>
              </div>

              <div class="space-y-4">
                <div>
                  <div class="text-xs font-medium text-muted">Redirect URIs</div>
                  <div class="mt-1 space-y-1">
                    <div
                      v-for="uri in data.app.redirectUris"
                      :key="uri"
                      class="text-xs text-info font-mono truncate"
                    >
                      {{ uri }}
                    </div>
                  </div>
                </div>
                <div>
                  <div class="text-xs font-medium text-muted">Owner</div>
                  <div class="flex items-center gap-2 mt-1">
                    <NuxtLink
                      :to="`/admin/users/${data.app.ownerId}`"
                      class="text-sm font-medium text-primary hover:underline"
                    >
                      {{ data.app.owner.name || 'Unnamed' }}
                    </NuxtLink>
                    <span class="text-xs text-muted">({{ data.app.owner.email }})</span>
                  </div>
                </div>
                <div>
                  <div class="text-xs font-medium text-muted">Created At</div>
                  <div class="text-sm text-highlighted mt-1">
                    {{ formatDateTime(data.app.createdAt) }}
                  </div>
                </div>
              </div>
            </div>
          </UCard>

          <UCard>
            <template #header>
              <h3 class="font-semibold">Usage Summary</h3>
            </template>
            <div class="flex flex-col gap-6 h-full justify-center py-4">
              <div class="text-center">
                <div class="text-4xl font-semibold text-highlighted">
                  {{ data.app._count.consents }}
                </div>
                <div class="text-sm text-muted mt-1">Total Authorized Users</div>
              </div>
              <div class="text-center">
                <div class="text-4xl font-semibold text-highlighted">
                  {{ data.app._count.tokens }}
                </div>
                <div class="text-sm text-muted mt-1">Total Tokens</div>
              </div>
            </div>
          </UCard>
        </div>

        <!-- Users Table -->
        <UCard>
          <template #header>
            <div class="flex items-center justify-between">
              <h3 class="font-semibold">Authorized Users</h3>
              <UBadge color="neutral" variant="soft"
                >{{ data.pagination?.total ?? data.users.length }} users</UBadge
              >
            </div>
          </template>

          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-default">
              <thead class="bg-muted">
                <tr class="text-left text-xs text-muted">
                  <th class="py-3 px-4">User</th>
                  <th class="py-3 px-4">Authorized At</th>
                  <th class="py-3 px-4">Last Activity</th>
                  <th class="py-3 px-4">Last IP</th>
                  <th class="py-3 px-4">Country</th>
                  <th class="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="user in data.users"
                  :key="user.id"
                  class="hover:bg-muted transition-colors"
                >
                  <td class="py-4 px-4 whitespace-nowrap">
                    <div class="flex items-center gap-3">
                      <UAvatar :src="user.image || undefined" :alt="user.name || ''" size="sm" />
                      <div>
                        <div class="text-sm font-medium text-highlighted">
                          {{ user.name || 'No name' }}
                        </div>
                        <div class="text-xs text-muted">
                          <NuxtLink
                            :to="`/admin/users/${user.id}`"
                            class="text-primary hover:underline"
                          >
                            {{ user.email }}
                          </NuxtLink>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td class="py-4 px-4 text-sm text-muted whitespace-nowrap">
                    {{ formatDate(user.authorizedAt) }}
                  </td>
                  <td class="py-4 px-4 text-sm text-muted whitespace-nowrap">
                    <span v-if="user.lastUsedAt">
                      {{ formatDateTime(user.lastUsedAt) }}
                    </span>
                    <span v-else class="text-muted">Never</span>
                  </td>
                  <td class="py-4 px-4 text-xs text-muted font-mono whitespace-nowrap">
                    {{ user.lastIp || '-' }}
                  </td>
                  <td class="py-4 px-4 text-sm text-muted whitespace-nowrap">
                    {{ user.registrationCountry || '-' }}
                  </td>
                  <td class="py-4 px-4 text-right">
                    <UButton
                      aria-label="View"
                      :to="`/admin/users/${user.id}`"
                      color="neutral"
                      variant="ghost"
                      icon="i-ph-eye-bold"
                      size="xs"
                    />
                  </td>
                </tr>
                <tr v-if="!data.users.length">
                  <td colspan="6" class="py-12 text-center text-muted text-sm">
                    No users have authorized this application yet.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div
            v-if="data.pagination && data.pagination.totalPages > 1"
            class="mt-4 flex items-center justify-between border-t border-default pt-4"
          >
            <p class="text-sm text-muted">
              Page {{ data.pagination.page }} of {{ data.pagination.totalPages }}
            </p>
            <UPagination
              v-model:page="page"
              :total="data.pagination.total"
              :items-per-page="data.pagination.limit"
            />
          </div>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
