<template>
  <NuxtLayout :name="layoutName">
    <PublicEventLanding v-if="!isUuid" :slug="routeParam" :campaign-slug="campaignSlug" />

    <UDashboardPanel v-else id="event-detail">
      <template #header>
        <UDashboardNavbar>
          <template #leading>
            <UButton icon="i-heroicons-arrow-left" color="neutral" variant="ghost" to="/events">
              {{ t('page_detail_back') }}
            </UButton>
          </template>

          <template #right>
            <div class="flex items-center gap-2">
              <UButton
                icon="i-heroicons-pencil-square"
                color="primary"
                variant="soft"
                size="sm"
                class="font-semibold"
                @click="
                  () => {
                    void openEditModal()
                  }
                "
              >
                {{ $t({ key: 'a11y_edit', ns: 'common' }) }}
              </UButton>
              <UButton
                :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                icon="i-heroicons-trash"
                color="error"
                variant="ghost"
                size="sm"
                @click="
                  () => {
                    void confirmDeleteEvent()
                  }
                "
              />
              <ClientOnly>
                <DashboardTriggerMonitorButton />
              </ClientOnly>
            </div>
          </template>
        </UDashboardNavbar>
      </template>

      <template #body>
        <div class="max-w-4xl mx-auto w-full p-0 sm:p-6 pb-24 space-y-4 sm:space-y-8">
          <div v-if="loading" class="flex items-center justify-center py-24">
            <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin text-primary-500" />
          </div>

          <div v-else-if="error" class="p-6 text-center">
            <UAlert
              icon="i-heroicons-exclamation-triangle"
              color="error"
              variant="soft"
              :title="t('page_detail_data_error')"
              :description="error"
            />
          </div>

          <div v-else-if="event" class="space-y-4 sm:space-y-8">
            <!-- 0. THE DATE HEADER -->
            <UCard
              :ui="{
                root: 'rounded-none sm:rounded-xl shadow-none sm:shadow border-x-0 sm:border-x'
              }"
              class="shadow-sm overflow-hidden border-primary-100 dark:border-primary-900/50"
            >
              <div class="flex items-center gap-2 sm:justify-between relative z-10 px-4 py-2">
                <div class="min-w-0 flex-1 grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
                  <!-- Title Section -->
                  <div class="md:col-span-2">
                    <div class="text-xs font-medium text-muted mb-1">
                      {{ formatLongDate(event) }}
                    </div>
                    <h1 class="text-2xl font-bold tracking-tight text-highlighted truncate">
                      {{ event.title }}
                    </h1>
                    <p class="text-xs font-medium text-muted mt-1">
                      {{
                        event.type ? eventTypeLabel(t, event.type) : t('page_detail_general_event')
                      }}
                      <span v-if="event.subType">/ {{ eventTypeLabel(t, event.subType) }}</span>
                    </p>
                  </div>

                  <!-- Priority Badge -->
                  <div
                    class="hidden md:flex md:col-span-1 items-center justify-end pl-6 border-l border-default"
                  >
                    <div class="space-y-1 text-right">
                      <span :class="getPriorityBadgeClass(event.priority)">
                        {{ t('page_detail_priority', { priority: event.priority }) }}
                      </span>
                      <p class="text-xs text-muted font-medium mt-1">
                        {{ t('page_detail_target_event') }}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
              <!-- Main Content (2/3) -->
              <div class="lg:col-span-2 space-y-4 sm:space-y-8">
                <UCard
                  :ui="{
                    root: 'rounded-none sm:rounded-xl shadow-none sm:shadow border-x-0 sm:border-x',
                    body: 'p-4 sm:p-6'
                  }"
                >
                  <!-- Key Stats Grid -->
                  <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                    <UiStatCard
                      v-if="event.distance"
                      :label="t('page_detail_distance')"
                      :value="eventDistanceValue(event.distance)"
                      :unit="distanceUnit"
                    />
                    <UiStatCard
                      v-if="event.elevation"
                      :label="t('page_detail_elevation')"
                      :value="elevationValue(event.elevation)"
                      :unit="elevationUnit"
                    />
                    <UiStatCard
                      v-if="event.expectedDuration"
                      :label="t('page_detail_duration')"
                      :value="event.expectedDuration"
                      unit="h"
                    />
                    <div class="rounded-xl p-3 sm:p-4 border border-default shadow-xs">
                      <div class="text-xs font-medium text-muted mb-1">
                        {{ t('page_detail_location') }}
                      </div>
                      <div class="text-sm font-semibold text-highlighted">
                        {{ formatLocation(event) || t('page_detail_tbd') }}
                      </div>
                    </div>
                  </div>

                  <!-- Details & Description -->
                  <div
                    v-if="event.description || event.startTime || event.websiteUrl"
                    class="mt-8 pt-8 border-t border-default space-y-6"
                  >
                    <div class="flex flex-wrap gap-6">
                      <div v-if="event.startTime" class="space-y-1">
                        <div class="text-xs font-medium text-muted">
                          {{ t('page_detail_start_time') }}
                        </div>
                        <div
                          class="text-sm font-semibold text-highlighted flex items-center gap-1.5"
                        >
                          <UIcon name="i-heroicons-clock" class="w-4 h-4 text-primary-500" />
                          {{ event.startTime }}
                        </div>
                      </div>
                      <div v-if="event.websiteUrl" class="space-y-1">
                        <div class="text-xs font-medium text-muted">
                          {{ t('page_detail_official_site') }}
                        </div>
                        <a
                          :href="event.websiteUrl"
                          target="_blank"
                          class="text-sm font-semibold text-primary-600 dark:text-primary-400 flex items-center gap-1.5 hover:underline transition-all"
                        >
                          <UIcon name="i-heroicons-link" class="w-4 h-4" />
                          {{ t('page_detail_visit_website') }}
                        </a>
                      </div>
                    </div>

                    <div v-if="event.description" class="space-y-2">
                      <h3 class="text-base font-semibold text-highlighted">
                        {{ t('page_detail_description') }}
                      </h3>
                      <p
                        class="text-sm text-default whitespace-pre-wrap leading-relaxed font-medium"
                      >
                        {{ event.description }}
                      </p>
                    </div>
                  </div>
                </UCard>
              </div>

              <!-- Sidebar (1/3) -->
              <div class="lg:col-span-1 space-y-4 sm:space-y-8">
                <!-- Linked Goals -->
                <UCard
                  v-if="event.goals && event.goals.length > 0"
                  :ui="{
                    root: 'rounded-none sm:rounded-xl shadow-none sm:shadow border-x-0 sm:border-x',
                    header: 'border-b border-default',
                    body: 'p-4 sm:p-6'
                  }"
                >
                  <template #header>
                    <h2 class="text-lg font-semibold text-highlighted flex items-center gap-2">
                      <UIcon name="i-heroicons-flag" class="w-4 h-4 text-primary-500" />
                      {{ t('page_detail_linked_goals') }}
                    </h2>
                  </template>

                  <div class="space-y-3">
                    <div
                      v-for="goal in event.goals"
                      :key="goal.id"
                      class="p-4 bg-muted/50 rounded-xl border border-default hover:border-primary-500/50 transition-all group"
                    >
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="text-xs font-semibold text-highlighted truncate">
                            {{ goal.title }}
                          </div>
                          <div class="text-xs text-muted mt-1 font-medium">
                            {{
                              t('page_detail_goal_target', {
                                date: formatStoredDate(goal.targetDate)
                              })
                            }}
                          </div>
                        </div>
                        <UBadge
                          :color="goal.status === 'COMPLETED' ? 'success' : 'primary'"
                          variant="soft"
                          size="xs"
                          class="font-semibold text-2xs"
                        >
                          {{
                            goal.status === 'COMPLETED'
                              ? t('page_detail_status_done')
                              : t('page_detail_status_active')
                          }}
                        </UBadge>
                      </div>
                    </div>
                  </div>
                </UCard>

                <!-- Empty State for Sidebar -->
                <div
                  v-else
                  class="bg-muted/50 rounded-none sm:rounded-xl p-8 text-center border-y sm:border border-default"
                >
                  <UIcon name="i-heroicons-flag" class="w-8 h-8 text-dimmed mx-auto mb-3" />
                  <p class="text-xs font-medium text-muted">
                    {{ t('page_detail_no_goals') }}
                  </p>
                  <p class="text-xs text-muted font-medium leading-relaxed mt-2 px-4">
                    {{ t('page_detail_no_goals_hint') }}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Event Form Modal (Edit) -->
        <UModal
          v-model:open="isEventFormOpen"
          :title="t('page_edit_title')"
          :description="t('page_edit_desc')"
        >
          <template #body>
            <EventForm
              :initial-data="event"
              @success="onEventUpdated"
              @cancel="isEventFormOpen = false"
            />
          </template>
        </UModal>

        <!-- Delete Confirmation Modal -->
        <UModal
          v-model:open="isDeleteModalOpen"
          :title="t('page_delete_title')"
          :description="t('page_delete_desc')"
        >
          <template #body>
            <div class="space-y-4">
              <p>
                {{ deleteConfirmParts[0] }}<strong>{{ event?.title }}</strong
                >{{ deleteConfirmParts[1] }}
              </p>
              <div class="flex justify-end gap-2">
                <UButton
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      isDeleteModalOpen = false
                    }
                  "
                  >{{ t('page_cancel') }}</UButton
                >
                <UButton
                  color="error"
                  variant="solid"
                  :loading="deleting"
                  @click="
                    () => {
                      void deleteEvent()
                    }
                  "
                  >{{ $t({ key: 'a11y_delete', ns: 'common' }) }}</UButton
                >
              </div>
            </div>
          </template>
        </UModal>
      </template>
    </UDashboardPanel>
  </NuxtLayout>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import EventForm from '~/components/events/EventForm.vue'
  import PublicEventLanding from '~/components/events/PublicEventLanding.vue'
  import { eventTypeLabel } from '~/utils/event-labels'

  const { distanceUnit, elevationUnit, eventDistanceValue, elevationValue } = useDistanceUnits()

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

  definePageMeta({
    layout: false,
    middleware: 'event-detail',
    auth: false
  })

  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const { timezone } = useFormat()
  const { t } = useTranslate('events')
  const { formatLocalizedDate, formatLocalizedDateRange } = useLocalizedDate()

  // Event dates are calendar days at UTC midnight.
  const formatLongDate = (event: any) =>
    formatLocalizedDateRange(event.date, event.endDate, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  const formatStoredDate = (date: string) =>
    formatLocalizedDate(formatStoredDay(date, timezone.value, 'yyyy-MM-dd'), {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })

  const routeParam = computed(() => String(route.params.id || ''))
  const isUuid = computed(() => UUID_RE.test(routeParam.value))
  const layoutName = computed(() => (isUuid.value ? 'default' : 'home'))
  const campaignSlug = computed(() => {
    const value = route.query.campaign
    return typeof value === 'string' ? value : null
  })

  const event = ref<any>(null)
  const loading = ref(true)
  const error = ref<string | null>(null)
  const isEventFormOpen = ref(false)
  const isDeleteModalOpen = ref(false)
  const deleting = ref(false)

  useHead(() => {
    if (!isUuid.value) {
      // PublicEventLanding sets SEO from the event payload
      return {}
    }
    if (!event.value) {
      return { title: t.value('page_detail_title') }
    }
    return {
      title: `${event.value.title} | Coach Watts`,
      meta: [
        {
          name: 'description',
          content: t.value('page_detail_meta_description', { title: event.value.title })
        }
      ]
    }
  })

  async function fetchEvent() {
    if (!isUuid.value) {
      loading.value = false
      return
    }

    loading.value = true
    error.value = null
    try {
      const id = route.params.id
      event.value = await $fetch<any, string & {}>(`/api/events/${id}`)
    } catch (e: any) {
      error.value = e.data?.message || e.message || t.value('page_detail_load_failed')
      console.error('Error fetching event:', e)
    } finally {
      loading.value = false
    }
  }

  function openEditModal() {
    isEventFormOpen.value = true
  }

  function onEventUpdated() {
    isEventFormOpen.value = false
    fetchEvent()
    toast.add({
      title: t.value('page_toast_success'),
      description: t.value('page_toast_updated'),
      color: 'success'
    })
  }

  // The title is rendered in bold, so split the sentence around it.
  const deleteConfirmParts = computed(() =>
    t.value('page_delete_confirm', { title: '\u0000' }).split('\u0000')
  )

  function confirmDeleteEvent() {
    isDeleteModalOpen.value = true
  }

  async function deleteEvent() {
    if (!event.value) return

    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/events/${event.value.id}`, {
        method: 'DELETE'
      })

      toast.add({
        title: t.value('page_toast_success'),
        description: t.value('page_toast_deleted'),
        color: 'success'
      })
      router.push('/events')
    } catch (error) {
      console.error('Error deleting event:', error)
      toast.add({
        title: t.value('page_toast_error'),
        description: t.value('page_toast_delete_failed'),
        color: 'error'
      })
    } finally {
      deleting.value = false
      isDeleteModalOpen.value = false
    }
  }

  function formatLocation(event: any) {
    const parts = []
    if (event.city) parts.push(event.city)
    if (event.country) parts.push(event.country)
    if (parts.length === 0 && event.location) return event.location
    return parts.join(', ')
  }

  function getPriorityBadgeClass(priority: string) {
    const baseClass = 'px-3 py-1 rounded-lg text-xs font-semibold'
    switch (priority) {
      case 'A':
        return `${baseClass} bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 shadow-sm`
      case 'B':
        return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800/50 shadow-sm`
      case 'C':
        return `${baseClass} bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 border border-gray-200 dark:border-gray-700 shadow-sm`
      default:
        return `${baseClass} bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 border border-gray-200 dark:border-gray-700 shadow-sm`
    }
  }

  onMounted(() => {
    fetchEvent()
  })

  watch(
    () => route.params.id,
    (newId, oldId) => {
      if (!newId || newId === oldId) return
      fetchEvent()
    }
  )
</script>
