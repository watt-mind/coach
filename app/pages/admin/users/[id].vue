<script setup lang="ts">
  import { useTimeAgo } from '@vueuse/core'
  import { KG_TO_LBS } from '~/utils/metrics'

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const route = useRoute()
  const { formatDate, formatDateTime, calculateAge } = useFormat()
  const userId = computed(() => String(route.params.id || ''))
  const toast = useToast()
  const { data: session } = useAuth()

  const { data, pending, error, refresh } = await useFetch(
    () => `/api/admin/users/${userId.value}`,
    { key: () => `admin-user-${userId.value}` }
  )

  const impersonating = ref(false)
  const deletingUser = ref(false)
  const togglingDeactivation = ref(false)
  const togglingLifetimeSubscription = ref(false)
  const isLifetimeModalOpen = ref(false)
  const lifetimeAction = ref<'grant' | 'revoke'>('grant')
  const sendingEmailIds = ref<string[]>([])
  const isDeleteModalOpen = ref(false)
  const isDeactivationModalOpen = ref(false)
  const deactivationReason = ref('')

  const isOwnAdminAccount = computed(() => {
    const sessionUser = session.value?.user as any
    const actorId = sessionUser?.originalUserId || sessionUser?.id
    return actorId === userId.value
  })

  async function impersonateUser() {
    impersonating.value = true
    try {
      await $fetch<any, string & {}>('/api/admin/impersonate', {
        method: 'POST',
        body: { userId: userId.value }
      })

      toast.add({
        title: 'Success',
        description: 'Redirecting to impersonated user dashboard...',
        color: 'success'
      })

      window.location.href = '/dashboard'
    } catch (error) {
      toast.add({
        title: 'Error',
        description: 'Failed to impersonate user',
        color: 'error'
      })
    } finally {
      impersonating.value = false
    }
  }

  const isSendableEmail = (status: string) => status === 'QUEUED' || status === 'FAILED'
  const isSendingEmail = (id: string) => sendingEmailIds.value.includes(id)

  const emailStatusColor = (status: string) => {
    switch (status) {
      case 'QUEUED':
        return 'neutral'
      case 'SENDING':
        return 'warning'
      case 'SENT':
        return 'primary'
      case 'DELIVERED':
      case 'OPENED':
      case 'CLICKED':
        return 'success'
      case 'BOUNCED':
      case 'FAILED':
      case 'COMPLAINED':
        return 'error'
      default:
        return 'neutral'
    }
  }

  async function sendDelivery(deliveryId: string) {
    if (!deliveryId || isSendingEmail(deliveryId)) return

    sendingEmailIds.value.push(deliveryId)
    try {
      const result = await $fetch<any, string & {}>(`/api/admin/emails/${deliveryId}/send`, {
        method: 'POST'
      })

      toast.add(
        result.success
          ? {
              title: 'Success',
              description: 'Email sent successfully via Resend',
              color: 'success'
            }
          : { title: 'Not sent', description: result.data?.errorMessage, color: 'warning' }
      )
      await refresh()
    } catch (error: any) {
      toast.add({
        title: 'Error',
        description: error?.message || 'Failed to send email',
        color: 'error'
      })
    } finally {
      sendingEmailIds.value = sendingEmailIds.value.filter((id) => id !== deliveryId)
    }
  }

  async function deleteUserAccount() {
    if (deletingUser.value || isOwnAdminAccount.value) return

    deletingUser.value = true
    try {
      await $fetch<any, string & {}>(`/api/admin/users/${userId.value}`, {
        method: 'DELETE'
      })
      toast.add({
        title: 'Deletion scheduled',
        description:
          'The user account has been scheduled for deletion and a transactional notification email was prepared.',
        color: 'success'
      })
      await navigateTo('/admin/users')
    } catch (error: any) {
      toast.add({
        title: 'Error',
        description:
          error?.data?.message || error?.message || 'Failed to schedule account deletion',
        color: 'error'
      })
    } finally {
      deletingUser.value = false
      isDeleteModalOpen.value = false
    }
  }

  const isDeactivated = computed(() => !!data.value?.profile.deactivatedAt)
  const isLifetimeSubscriber = computed(
    () => data.value?.profile.subscriptionStatus === 'CONTRIBUTOR'
  )

  const subscriptionStatusColor = (status: string) => {
    switch (status) {
      case 'ACTIVE':
      case 'CONTRIBUTOR':
        return 'success'
      case 'PAST_DUE':
      case 'UNPAID':
        return 'warning'
      case 'CANCELED':
        return 'neutral'
      default:
        return 'neutral'
    }
  }

  async function updateLifetimeSubscription() {
    if (togglingLifetimeSubscription.value) return

    togglingLifetimeSubscription.value = true
    try {
      await $fetch<any, string & {}>(`/api/admin/users/${userId.value}/lifetime-subscription`, {
        method: 'POST',
        body: {
          action: lifetimeAction.value,
          tier: 'PRO'
        }
      })

      toast.add({
        title:
          lifetimeAction.value === 'grant' ? 'Lifetime Pro granted' : 'Lifetime access revoked',
        description:
          lifetimeAction.value === 'grant'
            ? 'This user now has permanent Pro access that Stripe sync will not overwrite.'
            : 'The user has been downgraded to the free tier.',
        color: lifetimeAction.value === 'grant' ? 'success' : 'warning'
      })

      isLifetimeModalOpen.value = false
      await refresh()
    } catch (error: any) {
      toast.add({
        title: 'Error',
        description:
          error?.data?.statusMessage ||
          error?.data?.message ||
          error?.message ||
          'Failed to update lifetime subscription',
        color: 'error'
      })
    } finally {
      togglingLifetimeSubscription.value = false
    }
  }

  async function deactivateUserAccount() {
    if (togglingDeactivation.value || isOwnAdminAccount.value) return

    togglingDeactivation.value = true
    try {
      await $fetch<any, string & {}>(`/api/admin/users/${userId.value}/deactivate`, {
        method: 'POST',
        body: {
          reason: deactivationReason.value.trim() || undefined
        }
      })
      toast.add({
        title: 'Account deactivated',
        description: 'The user was signed out and future logins are now blocked.',
        color: 'warning'
      })
      deactivationReason.value = ''
      isDeactivationModalOpen.value = false
      await refresh()
    } catch (error: any) {
      toast.add({
        title: 'Error',
        description: error?.data?.message || error?.message || 'Failed to deactivate account',
        color: 'error'
      })
    } finally {
      togglingDeactivation.value = false
    }
  }

  async function reactivateUserAccount() {
    if (togglingDeactivation.value) return

    togglingDeactivation.value = true
    try {
      await $fetch<any, string & {}>(`/api/admin/users/${userId.value}/reactivate`, {
        method: 'POST'
      })
      toast.add({
        title: 'Account reactivated',
        description: 'The user can sign in again immediately.',
        color: 'success'
      })
      await refresh()
    } catch (error: any) {
      toast.add({
        title: 'Error',
        description: error?.data?.message || error?.message || 'Failed to reactivate account',
        color: 'error'
      })
    } finally {
      togglingDeactivation.value = false
    }
  }

  useHead({
    title: computed(() => `User: ${data.value?.profile.name || 'Unknown'}`)
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="`User: ${data?.profile.name || 'Unknown'}`">
        <template #leading>
          <UButton
            aria-label="Back"
            to="/admin/users"
            icon="i-ph-arrow-left-bold"
            color="neutral"
            variant="ghost"
          />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <UButton
              v-if="isDeactivated"
              color="warning"
              variant="soft"
              icon="i-ph-user-check-bold"
              label="Reactivate"
              :loading="togglingDeactivation"
              @click="
                () => {
                  void reactivateUserAccount()
                }
              "
            />
            <UButton
              v-else
              color="warning"
              variant="soft"
              icon="i-ph-user-minus-bold"
              label="Deactivate"
              :disabled="isOwnAdminAccount"
              :loading="togglingDeactivation"
              @click="
                () => {
                  isDeactivationModalOpen = true
                }
              "
            />
            <UButton
              color="neutral"
              variant="soft"
              icon="i-ph-user-gear-bold"
              label="Impersonate"
              :disabled="isOwnAdminAccount"
              :loading="impersonating"
              @click="
                () => {
                  void impersonateUser()
                }
              "
            />
            <UButton
              aria-label="Refresh"
              color="neutral"
              variant="ghost"
              icon="i-ph-arrows-clockwise-bold"
              :loading="pending"
              @click="() => refresh()"
            />
            <UButton
              color="error"
              variant="soft"
              icon="i-ph-trash-bold"
              label="Delete Account"
              :disabled="isOwnAdminAccount"
              @click="
                () => {
                  isDeleteModalOpen = true
                }
              "
            />
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-6 space-y-6">
        <div v-if="pending" class="flex items-center justify-center p-12">
          <UIcon name="i-ph-circle-notch-bold" class="animate-spin h-8 w-8 text-gray-400" />
        </div>

        <UAlert
          v-else-if="error"
          color="error"
          variant="soft"
          icon="i-ph-warning-circle-bold"
          title="Failed to load user"
          :description="error.message || 'This user could not be loaded.'"
          class="max-w-lg mx-auto"
        >
          <template #actions>
            <UButton
              color="error"
              variant="soft"
              size="xs"
              icon="i-ph-arrows-clockwise-bold"
              @click="
                () => {
                  void refresh()
                }
              "
            >
              Retry
            </UButton>
            <UButton color="neutral" variant="soft" size="xs" to="/admin/users">
              Back to Users
            </UButton>
          </template>
        </UAlert>

        <div v-else-if="!data" class="text-center py-20 text-gray-500">
          User not found.
          <div class="mt-4">
            <UButton color="primary" to="/admin/users">Back to Users</UButton>
          </div>
        </div>

        <template v-else-if="data">
          <!-- Top Stats -->
          <div class="grid grid-cols-1 md:grid-cols-4 gap-6">
            <UCard>
              <div class="text-center">
                <div class="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">
                  Total Workouts
                </div>
                <div class="text-2xl font-bold">{{ data.profile._count.workouts }}</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">
                  AI Cost
                </div>
                <div class="text-2xl font-bold text-emerald-600">
                  ${{ data.stats.totalCost.toFixed(4) }}
                </div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">
                  Generated Reports
                </div>
                <div class="text-2xl font-bold">{{ data.profile._count.reports }}</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">
                  Last Active
                </div>
                <div class="text-sm font-medium mt-1">
                  {{ formatDate(data.stats.lastActive) }}
                </div>
                <div class="text-xs text-gray-400">
                  {{ useTimeAgo(data.stats.lastActive).value }}
                </div>
              </div>
            </UCard>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <!-- Profile Details -->
            <UCard class="lg:col-span-2">
              <template #header>
                <h3 class="font-semibold">Profile & Settings</h3>
              </template>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
                <!-- Identity -->
                <div class="space-y-4">
                  <h4 class="text-xs font-bold text-gray-500 uppercase">Identity</h4>
                  <dl class="space-y-2 text-sm">
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Email</dt>
                      <dd class="font-medium">
                        <NuxtLink
                          :to="`/admin/users/${data.profile.id}`"
                          class="text-primary hover:underline"
                        >
                          {{ data.profile.email }}
                        </NuxtLink>
                      </dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Joined</dt>
                      <dd>{{ formatDate(data.profile.createdAt) }}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Reg. Country</dt>
                      <dd>{{ data.profile.registrationCountry || 'Unknown' }}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Role</dt>
                      <dd>
                        <UBadge :color="data.profile.isAdmin ? 'primary' : 'neutral'" size="xs">
                          {{ data.profile.isAdmin ? 'Admin' : 'User' }}
                        </UBadge>
                      </dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Account</dt>
                      <dd>
                        <UBadge :color="isDeactivated ? 'warning' : 'success'" size="xs">
                          {{ isDeactivated ? 'Deactivated' : 'Active' }}
                        </UBadge>
                      </dd>
                    </div>
                    <div v-if="data.profile.deactivatedAt" class="flex justify-between gap-4">
                      <dt class="text-gray-500">Deactivated</dt>
                      <dd class="text-right">
                        {{ formatDateTime(data.profile.deactivatedAt) }}
                      </dd>
                    </div>
                    <div v-if="data.profile.deactivationReason" class="flex justify-between gap-4">
                      <dt class="text-gray-500">Reason</dt>
                      <dd class="text-right">{{ data.profile.deactivationReason }}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Auth Provider</dt>
                      <dd class="flex gap-1">
                        <UBadge
                          v-for="acc in data.profile.accounts"
                          :key="acc.provider"
                          color="neutral"
                          variant="subtle"
                          size="xs"
                        >
                          {{ acc.provider }}
                        </UBadge>
                      </dd>
                    </div>
                  </dl>
                </div>

                <!-- Physical & Coaching -->
                <div class="space-y-4">
                  <h4 class="text-xs font-bold text-gray-500 uppercase">Coaching Profile</h4>
                  <dl class="space-y-2 text-sm">
                    <div class="flex justify-between">
                      <dt class="text-gray-500">FTP</dt>
                      <dd class="font-medium">{{ data.profile.ftp || '--' }} W</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Max HR</dt>
                      <dd class="font-medium">{{ data.profile.maxHr || '--' }} bpm</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Weight</dt>
                      <dd class="font-medium">
                        {{
                          data.profile.weight
                            ? data.profile.weightUnits === 'Pounds'
                              ? `${(data.profile.weight * KG_TO_LBS).toFixed(2)} lbs`
                              : `${data.profile.weight.toFixed(2)} kg`
                            : '--'
                        }}
                      </dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-gray-500">Age</dt>
                      <dd class="font-medium">
                        {{ data.profile.dob ? (calculateAge(data.profile.dob) ?? '--') : '--' }}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              <div class="mt-6 pt-6 border-t border-gray-100 dark:border-gray-800">
                <h4 class="text-xs font-bold text-gray-500 uppercase mb-4">Athlete Scores</h4>
                <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div class="p-3 bg-gray-50 dark:bg-gray-800 rounded-lg text-center">
                    <div class="text-2xl font-bold text-blue-500">
                      {{ data.profile.currentFitnessScore || '-' }}
                    </div>
                    <div class="text-xs text-gray-500 mt-1">Fitness</div>
                  </div>
                  <div class="p-3 bg-gray-50 dark:bg-gray-800 rounded-lg text-center">
                    <div class="text-2xl font-bold text-green-500">
                      {{ data.profile.recoveryCapacityScore || '-' }}
                    </div>
                    <div class="text-xs text-gray-500 mt-1">Recovery</div>
                  </div>
                  <div class="p-3 bg-gray-50 dark:bg-gray-800 rounded-lg text-center">
                    <div class="text-2xl font-bold text-amber-500">
                      {{ data.profile.nutritionComplianceScore || '-' }}
                    </div>
                    <div class="text-xs text-gray-500 mt-1">Nutrition</div>
                  </div>
                  <div class="p-3 bg-gray-50 dark:bg-gray-800 rounded-lg text-center">
                    <div class="text-2xl font-bold text-purple-500">
                      {{ data.profile.trainingConsistencyScore || '-' }}
                    </div>
                    <div class="text-xs text-gray-500 mt-1">Consistency</div>
                  </div>
                </div>
              </div>
            </UCard>

            <!-- Integrations -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Integrations</h3>
              </template>
              <div class="space-y-4">
                <div
                  v-for="int in data.profile.integrations"
                  :key="int.id"
                  class="flex items-center justify-between p-3 border border-gray-100 dark:border-gray-800 rounded-lg"
                >
                  <div>
                    <div class="font-medium capitalize">{{ int.provider }}</div>
                    <div class="text-xs text-gray-500">
                      Last sync: {{ int.lastSyncAt ? useTimeAgo(int.lastSyncAt).value : 'Never' }}
                    </div>
                  </div>
                  <UBadge
                    :color="
                      int.syncStatus === 'SUCCESS'
                        ? 'success'
                        : int.syncStatus === 'FAILED'
                          ? 'error'
                          : int.syncStatus === 'RATE_LIMITED'
                            ? 'warning'
                            : 'neutral'
                    "
                    variant="subtle"
                    size="xs"
                  >
                    {{ int.syncStatus || 'UNKNOWN' }}
                  </UBadge>
                </div>
                <div
                  v-if="!data.profile.integrations.length"
                  class="text-center text-sm text-gray-500 py-4"
                >
                  No active integrations
                </div>
              </div>
            </UCard>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <UCard class="lg:col-span-2">
              <template #header>
                <div class="flex items-center justify-between gap-4">
                  <h3 class="font-semibold">Subscription</h3>
                  <UBadge v-if="isLifetimeSubscriber" color="success" variant="subtle" size="sm">
                    Lifetime
                  </UBadge>
                </div>
              </template>

              <dl class="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div class="flex justify-between gap-4">
                  <dt class="text-gray-500">Tier</dt>
                  <dd class="font-medium">{{ data.profile.subscriptionTier }}</dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-gray-500">Status</dt>
                  <dd>
                    <UBadge
                      :color="subscriptionStatusColor(data.profile.subscriptionStatus)"
                      variant="subtle"
                      size="xs"
                    >
                      {{ data.profile.subscriptionStatus }}
                    </UBadge>
                  </dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-gray-500">Period End</dt>
                  <dd>
                    {{
                      data.profile.subscriptionPeriodEnd
                        ? formatDate(data.profile.subscriptionPeriodEnd)
                        : isLifetimeSubscriber
                          ? 'Never'
                          : '—'
                    }}
                  </dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-gray-500">Stripe Customer</dt>
                  <dd class="font-mono text-xs truncate max-w-[12rem]">
                    {{ data.profile.stripeCustomerId || '—' }}
                  </dd>
                </div>
              </dl>

              <div
                class="mt-6 pt-6 border-t border-gray-100 dark:border-gray-800 flex flex-wrap gap-2"
              >
                <UButton
                  v-if="!isLifetimeSubscriber"
                  color="primary"
                  variant="soft"
                  icon="i-ph-infinity-bold"
                  label="Grant Lifetime Pro"
                  :loading="togglingLifetimeSubscription"
                  @click="
                    () => {
                      lifetimeAction = 'grant'
                      isLifetimeModalOpen = true
                    }
                  "
                />
                <UButton
                  v-else
                  color="warning"
                  variant="soft"
                  icon="i-ph-infinity-bold"
                  label="Revoke Lifetime Access"
                  :loading="togglingLifetimeSubscription"
                  @click="
                    () => {
                      lifetimeAction = 'revoke'
                      isLifetimeModalOpen = true
                    }
                  "
                />
              </div>
            </UCard>
          </div>

          <!-- Recent Activity -->
          <UCard>
            <template #header>
              <h3 class="font-semibold">Recent Workouts</h3>
            </template>
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead>
                  <tr class="text-left text-xs uppercase text-gray-500">
                    <th class="py-2">Date</th>
                    <th class="py-2">Activity</th>
                    <th class="py-2">Type</th>
                    <th class="py-2 text-right">Duration</th>
                    <th class="py-2 text-right">TSS</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                  <tr v-for="workout in data.recentWorkouts" :key="workout.id">
                    <td class="py-2 whitespace-nowrap text-gray-500">
                      {{ formatDate(workout.date) }}
                    </td>
                    <td class="py-2 font-medium">{{ workout.title }}</td>
                    <td class="py-2">
                      <UBadge color="neutral" variant="soft" size="xs">{{ workout.type }}</UBadge>
                    </td>
                    <td class="py-2 text-right font-mono">
                      {{ Math.round(workout.durationSec / 60) }}m
                    </td>
                    <td class="py-2 text-right font-mono">{{ workout.tss || '-' }}</td>
                  </tr>
                  <tr v-if="!data.recentWorkouts.length">
                    <td colspan="5" class="py-4 text-center text-gray-500">No workouts recorded</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </UCard>

          <UCard>
            <template #header>
              <div class="flex items-center justify-between gap-4">
                <h3 class="font-semibold">Email Deliveries</h3>
                <div class="flex items-center gap-3">
                  <UBadge color="warning" variant="subtle" size="sm">
                    Pending: {{ data.emailStats.pendingCount }}
                  </UBadge>
                  <UButton
                    :to="`/admin/emails?userId=${data.profile.id}`"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-ph-arrow-square-out-bold"
                    label="Open Email Admin"
                  />
                </div>
              </div>
            </template>
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead>
                  <tr class="text-left text-xs uppercase text-gray-500">
                    <th class="py-2">Queued At</th>
                    <th class="py-2">Subject</th>
                    <th class="py-2">Template</th>
                    <th class="py-2">Status</th>
                    <th class="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                  <tr v-for="delivery in data.recentEmailDeliveries" :key="delivery.id">
                    <td class="py-2 whitespace-nowrap text-gray-500">
                      {{ formatDateTime(delivery.createdAt) }}
                    </td>
                    <td class="py-2 max-w-[26rem] truncate" :title="delivery.subject">
                      {{ delivery.subject }}
                    </td>
                    <td class="py-2">
                      <UBadge color="neutral" variant="soft" size="xs">
                        {{ delivery.templateKey }}
                      </UBadge>
                    </td>
                    <td class="py-2">
                      <UBadge :color="emailStatusColor(delivery.status)" variant="subtle" size="xs">
                        {{ delivery.status }}
                      </UBadge>
                    </td>
                    <td class="py-2 text-right">
                      <div class="flex items-center justify-end gap-2">
                        <UButton
                          v-if="isSendableEmail(delivery.status)"
                          aria-label="Send"
                          color="primary"
                          variant="ghost"
                          icon="i-ph-paper-plane-tilt-bold"
                          size="xs"
                          :loading="isSendingEmail(delivery.id)"
                          @click="
                            () => {
                              void sendDelivery(delivery.id)
                            }
                          "
                        />
                        <UButton
                          aria-label="View"
                          :to="`/admin/emails?userId=${data.profile.id}`"
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-eye-bold"
                          size="xs"
                        />
                      </div>
                    </td>
                  </tr>
                  <tr v-if="!data.recentEmailDeliveries.length">
                    <td colspan="5" class="py-4 text-center text-gray-500">
                      No email deliveries recorded
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </UCard>

          <!-- Recent LLM Usage -->
          <UCard>
            <template #header>
              <h3 class="font-semibold">Recent AI Usage</h3>
            </template>
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead>
                  <tr class="text-left text-xs uppercase text-gray-500">
                    <th class="py-2">Time</th>
                    <th class="py-2">Operation</th>
                    <th class="py-2">Model</th>
                    <th class="py-2 text-right">Tokens</th>
                    <th class="py-2 text-right">Cost</th>
                    <th class="py-2 text-center">Status</th>
                    <th class="py-2"></th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                  <tr v-for="log in data.recentLlmUsage" :key="log.id">
                    <td class="py-2 whitespace-nowrap text-gray-500">
                      {{ formatDateTime(log.createdAt) }}
                    </td>
                    <td class="py-2">
                      <UBadge color="neutral" variant="soft" size="xs" class="capitalize">{{
                        log.operation.replace(/_/g, ' ')
                      }}</UBadge>
                    </td>
                    <td class="py-2 text-xs font-mono text-gray-500">{{ log.model }}</td>
                    <td class="py-2 text-right font-mono">
                      {{ log.totalTokens?.toLocaleString() || '-' }}
                    </td>
                    <td class="py-2 text-right font-mono text-emerald-600 dark:text-emerald-400">
                      ${{ log.estimatedCost?.toFixed(5) || '0.00' }}
                    </td>
                    <td class="py-2 text-center">
                      <UIcon
                        :name="log.success ? 'i-ph-check-circle-bold' : 'i-ph-x-circle-bold'"
                        :class="log.success ? 'text-green-500' : 'text-red-500'"
                        class="w-4 h-4"
                      />
                    </td>
                    <td class="py-2 text-right">
                      <UButton
                        aria-label="View"
                        :to="`/admin/llm/logs/${log.id}`"
                        color="neutral"
                        variant="ghost"
                        icon="i-ph-eye-bold"
                        size="xs"
                      />
                    </td>
                  </tr>
                  <tr v-if="!data.recentLlmUsage.length">
                    <td colspan="6" class="py-4 text-center text-gray-500">No AI usage recorded</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </UCard>
        </template>
      </div>
    </template>
  </UDashboardPanel>

  <UModal
    v-model:open="isDeactivationModalOpen"
    title="Deactivate User Account"
    description="This disables future logins while preserving the account for possible reactivation."
  >
    <template #body>
      <p class="text-warning font-semibold mb-2">The user will be signed out immediately.</p>
      <p v-if="isOwnAdminAccount" class="text-sm text-warning mb-4">
        You cannot deactivate your own account from the admin panel.
      </p>
      <p v-else class="mb-4">
        This will block sign-in for <strong>{{ data?.profile.email }}</strong> until the account is
        reactivated.
      </p>
      <UFormField label="Reason" help="Optional note for audit history and support context.">
        <UTextarea
          v-model="deactivationReason"
          :rows="4"
          placeholder="Requested by support ticket, fraud concern, temporary pause, etc."
        />
      </UFormField>
    </template>

    <template #footer>
      <div class="flex gap-2 justify-end w-full">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isDeactivationModalOpen = false
            }
          "
        >
          Cancel
        </UButton>
        <UButton
          color="warning"
          :loading="togglingDeactivation"
          :disabled="isOwnAdminAccount"
          @click="
            () => {
              void deactivateUserAccount()
            }
          "
        >
          Deactivate Account
        </UButton>
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="isDeleteModalOpen"
    title="Delete User Account"
    description="Dangerous: this will schedule permanent deletion of the entire user account."
  >
    <template #body>
      <p class="text-error font-semibold mb-2">Warning: this action is irreversible.</p>
      <p v-if="isOwnAdminAccount" class="text-sm text-warning">
        You cannot use the admin deletion action on your own account.
      </p>
      <p v-else>
        This will schedule deletion for <strong>{{ data?.profile.email }}</strong>, invalidate all
        active sessions, and prepare a transactional notification email.
      </p>
    </template>

    <template #footer>
      <div class="flex gap-2 justify-end w-full">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isDeleteModalOpen = false
            }
          "
          >Cancel</UButton
        >
        <UButton
          color="error"
          :loading="deletingUser"
          :disabled="isOwnAdminAccount"
          @click="
            () => {
              void deleteUserAccount()
            }
          "
        >
          Delete Account
        </UButton>
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="isLifetimeModalOpen"
    :title="lifetimeAction === 'grant' ? 'Grant Lifetime Pro' : 'Revoke Lifetime Access'"
    :description="
      lifetimeAction === 'grant'
        ? 'Give this user permanent Pro access that Stripe sync will not overwrite.'
        : 'Remove lifetime access and downgrade this user to the free tier.'
    "
  >
    <template #body>
      <p v-if="lifetimeAction === 'grant'" class="mb-4">
        <strong>{{ data?.profile.email }}</strong> will receive permanent Pro access with no billing
        period end. Stripe webhooks and sync jobs will skip this user.
      </p>
      <p v-else class="mb-4">
        This will remove lifetime access for <strong>{{ data?.profile.email }}</strong> and set
        their subscription to the free tier.
      </p>
    </template>

    <template #footer>
      <div class="flex gap-2 justify-end w-full">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isLifetimeModalOpen = false
            }
          "
        >
          Cancel
        </UButton>
        <UButton
          :color="lifetimeAction === 'grant' ? 'primary' : 'warning'"
          :loading="togglingLifetimeSubscription"
          @click="
            () => {
              void updateLifetimeSubscription()
            }
          "
        >
          {{ lifetimeAction === 'grant' ? 'Grant Lifetime Pro' : 'Revoke Lifetime Access' }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
