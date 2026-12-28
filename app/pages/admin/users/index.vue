<script setup lang="ts">
  import { refDebounced } from '@vueuse/core'

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const { formatDate } = useFormat()
  const page = ref(1)
  const pageCount = ref(10)
  const search = ref('')

  // Debounce search to avoid too many requests
  const debouncedSearch = refDebounced(search, 300)

  // Reset page when search changes
  watch(debouncedSearch, () => {
    page.value = 1
  })

  const { data, pending, error, refresh } = await useFetch('/api/admin/users', {
    query: {
      page,
      limit: pageCount,
      q: debouncedSearch
    },
    watch: [page, pageCount, debouncedSearch]
  })

  const users = computed(() => data.value?.users || [])
  const total = computed(() => data.value?.total || 0)

  const impersonating = ref<string | null>(null)
  const toast = useToast()

  async function impersonateUser(userId: string) {
    impersonating.value = userId
    try {
      await $fetch<any, string & {}>('/api/admin/impersonate', {
        method: 'POST',
        body: { userId }
      })

      toast.add({
        title: 'Success',
        description: 'Redirecting to impersonated user dashboard...',
        color: 'success'
      })

      // Force hard reload to ensure cookies are picked up and session is re-evaluated
      window.location.href = '/dashboard'
    } catch (error) {
      toast.add({
        title: 'Error',
        description: 'Failed to impersonate user',
        color: 'error'
      })
    } finally {
      impersonating.value = null
    }
  }

  useHead({
    title: 'User Management',
    meta: [{ name: 'description', content: 'Coach Watts user administration and management.' }]
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Users Management">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div>
        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div
            class="px-6 py-4 border-b border-default flex flex-col sm:flex-row justify-between items-center gap-4"
          >
            <div>
              <h2 class="text-xl font-semibold text-highlighted">Registered Users</h2>
              <p class="text-sm text-toned mt-1">Manage and troubleshoot user accounts</p>
            </div>
            <div class="flex items-center gap-3 w-full sm:w-auto">
              <UInput
                v-model="search"
                icon="i-ph-magnifying-glass-bold"
                placeholder="Search users..."
                class="w-full sm:w-64"
              >
                <template v-if="search" #trailing>
                  <UButton
                    aria-label="Close"
                    color="neutral"
                    variant="link"
                    icon="i-ph-x-bold"
                    :padded="false"
                    @click="
                      () => {
                        search = ''
                      }
                    "
                  />
                </template>
              </UInput>
              <UButton
                aria-label="Refresh"
                icon="i-ph-arrow-clockwise-bold"
                color="neutral"
                variant="ghost"
                :loading="pending"
                @click="() => refresh()"
              />
            </div>
          </div>

          <div v-if="pending" class="p-8 text-center text-toned">
            <UIcon name="i-ph-circle-notch-bold" class="animate-spin h-8 w-8 mx-auto mb-2" />
            Loading users...
          </div>

          <div v-else-if="error" class="p-8 text-center space-y-3">
            <p class="text-sm font-medium text-error">Failed to load users.</p>
            <UButton color="neutral" variant="outline" size="sm" @click="() => refresh()">
              Retry
            </UButton>
          </div>

          <div v-else-if="!users.length" class="p-8 text-center text-toned">No users found.</div>

          <div v-else>
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-default">
                <thead class="bg-muted">
                  <tr>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">User</th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">Integrations</th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">Stats</th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">LLM Usage</th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">Joined</th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">Country</th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">LLM Spending</th>
                    <th class="px-4 py-3 text-right text-xs font-medium text-muted">Actions</th>
                  </tr>
                </thead>
                <tbody class="bg-default divide-y divide-default">
                  <tr v-for="user in users as any[]" :key="user.id">
                    <td class="px-4 py-4 whitespace-nowrap">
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
                    <td class="px-4 py-4 whitespace-nowrap">
                      <div class="flex gap-1 flex-wrap max-w-[200px]">
                        <UBadge
                          v-for="integration in user.integrations"
                          :key="integration.provider"
                          size="xs"
                          color="neutral"
                          variant="subtle"
                        >
                          {{ integration.provider }}
                        </UBadge>
                        <span v-if="!user.integrations?.length" class="text-xs text-muted"
                          >None</span
                        >
                      </div>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap">
                      <div class="text-xs space-y-1">
                        <div>
                          <span class="font-semibold">{{ user._count?.workouts || 0 }}</span>
                          workouts
                        </div>
                        <div>
                          <span class="font-semibold">{{ user._count?.plannedWorkouts || 0 }}</span>
                          planned
                        </div>
                        <div>
                          <span class="font-semibold">{{ user._count?.nutrition || 0 }}</span> meals
                        </div>
                        <div>
                          <span class="font-semibold">{{
                            user._count?.chatParticipations || 0
                          }}</span>
                          chats
                        </div>
                      </div>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap">
                      <div class="text-xs">
                        <span class="font-semibold">{{ user.llmUsage?.count || 0 }}</span> calls
                      </div>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                      {{ formatDate(user.createdAt) }}
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                      <span v-if="user.registrationCountry" class="flex items-center gap-1">
                        {{ user.registrationCountry }}
                      </span>
                      <span v-else class="text-muted">Unknown</span>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm font-medium text-highlighted">
                      {{
                        new Intl.NumberFormat('en-US', {
                          style: 'currency',
                          currency: 'USD'
                        }).format(user.llmUsage?.cost || 0)
                      }}
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <div class="flex justify-end gap-2">
                        <UButton
                          :to="`/admin/users/${user.id}`"
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-eye-bold"
                          size="xs"
                          aria-label="View Details"
                        />
                        <UButton
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-user-gear-bold"
                          label="Impersonate"
                          size="xs"
                          :loading="impersonating === user.id"
                          @click="
                            () => {
                              void impersonateUser(user.id)
                            }
                          "
                        />
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Pagination -->
            <div class="px-6 py-4 flex items-center justify-between border-t border-default">
              <p class="text-sm text-muted">Page {{ page }} ({{ total }} users)</p>
              <UPagination v-model:page="page" :total="total" :items-per-page="pageCount" />
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
