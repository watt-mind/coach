<template>
  <NuxtLayout :name="layoutName">
    <PublicEventLanding v-if="!isUuid" :slug="routeParam" :campaign-slug="campaignSlug" />

    <UDashboardPanel v-else id="event-detail">
      <template #header>
        <UDashboardNavbar>
          <template #leading>
            <UiBackButton to="/events" />
          </template>

          <template #right>
            <div v-if="event && !loading && !error" class="flex items-center gap-2">
              <UButton
                icon="i-ph-note-pencil-bold"
                color="neutral"
                variant="outline"
                size="sm"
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
                icon="i-ph-trash-bold"
                color="error"
                variant="ghost"
                size="sm"
                @click="
                  () => {
                    void confirmDeleteEvent()
                  }
                "
              />
              <DashboardTriggerMonitorButton />
            </div>
          </template>
        </UDashboardNavbar>
      </template>

      <template #body>
        <div class="max-w-4xl mx-auto w-full space-y-4 sm:space-y-6">
          <UiPageSkeleton v-if="loading" title />

          <div v-else-if="error" class="p-6 text-center">
            <UAlert
              icon="i-ph-warning-bold"
              color="error"
              variant="soft"
              :title="t('page_detail_data_error')"
              :description="error"
            />
          </div>

          <div v-else-if="event" class="space-y-4 sm:space-y-6">
            <header class="flex items-start justify-between gap-4">
              <div class="min-w-0">
                <h1 class="text-2xl font-semibold tracking-tight text-highlighted wrap-break-word">
                  {{ event.title }}
                </h1>
                <p class="mt-1 text-sm text-muted">
                  {{ formatLongDate(event) }} ·
                  {{ event.type ? eventTypeLabel(t, event.type) : t('page_detail_general_event')
                  }}<template v-if="event.subType"
                    >, {{ eventTypeLabel(t, event.subType) }}</template
                  >
                </p>
              </div>
              <span v-if="event.priority" :class="getPriorityBadgeClass(event.priority)">
                {{ t('page_detail_priority', { priority: event.priority }) }}
              </span>
            </header>

            <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
              <!-- Main Content (2/3) -->
              <div class="lg:col-span-2 space-y-4 sm:space-y-6">
                <UCard :ui="{ body: 'p-4 sm:p-5' }">
                  <!-- Key Stats Grid -->
                  <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                    <UiStatCard
                      v-if="event.distance"
                      flat
                      :label="t('page_detail_distance')"
                      :value="
                        formatNumber(eventDistanceValue(event.distance), 1, { trimZeros: true })
                      "
                      :unit="distanceUnit"
                    />
                    <UiStatCard
                      v-if="event.elevation != null"
                      flat
                      :label="t('page_detail_elevation')"
                      :value="formatNumber(elevationValue(event.elevation))"
                      :unit="elevationUnit"
                    />
                    <UiStatCard
                      v-if="event.expectedDuration"
                      flat
                      :label="t('page_detail_duration')"
                      :value="formatNumber(event.expectedDuration, 2, { trimZeros: true })"
                      unit="h"
                    />
                    <UiStatCard
                      flat
                      :label="t('page_detail_location')"
                      :value="formatLocation(event) || t('page_detail_tbd')"
                    />
                  </div>

                  <!-- Details & Description -->
                  <div
                    v-if="event.description || event.startTime || event.websiteUrl"
                    class="mt-5 pt-5 border-t border-default space-y-6"
                  >
                    <div class="flex flex-wrap gap-6">
                      <div v-if="event.startTime" class="space-y-1">
                        <div class="text-xs font-medium text-muted">
                          {{ t('page_detail_start_time') }}
                        </div>
                        <div
                          class="text-sm font-semibold text-highlighted flex items-center gap-1.5"
                        >
                          <UIcon name="i-ph-clock-bold" class="w-4 h-4 text-muted" />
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
                          class="text-sm font-semibold text-primary flex items-center gap-1.5 hover:underline transition-all"
                        >
                          <UIcon name="i-ph-link-bold" class="w-4 h-4" />
                          {{ t('page_detail_visit_website') }}
                        </a>
                      </div>
                    </div>

                    <div v-if="event.description" class="space-y-2">
                      <h2 class="text-base font-semibold text-highlighted">
                        {{ t('page_detail_description') }}
                      </h2>
                      <p class="text-sm text-default whitespace-pre-wrap leading-relaxed">
                        {{ event.description }}
                      </p>
                    </div>
                  </div>
                </UCard>

                <RacePlanCard :key="event.id" :event="event" @edit="openEditModal" />
              </div>

              <!-- Sidebar (1/3) -->
              <div class="lg:col-span-1 space-y-4 sm:space-y-6">
                <!-- Linked Goals -->
                <UCard v-if="event.goals && event.goals.length > 0" :ui="{ body: 'p-4 sm:p-5' }">
                  <template #header>
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ t('page_detail_linked_goals') }}
                    </h2>
                  </template>

                  <div class="divide-y divide-default">
                    <div
                      v-for="goal in event.goals"
                      :key="goal.id"
                      class="transition-all group py-3 first:pt-0 last:pb-0"
                    >
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="text-sm font-semibold text-highlighted">
                            {{ goal.title }}
                          </div>
                          <div v-if="goal.targetDate" class="text-xs text-muted mt-1 font-medium">
                            {{
                              t('page_detail_goal_target', {
                                date: formatStoredDate(goal.targetDate)
                              })
                            }}
                          </div>
                        </div>
                        <UBadge
                          :color="
                            goal.status === 'COMPLETED'
                              ? 'success'
                              : goal.status === 'ARCHIVED'
                                ? 'neutral'
                                : 'primary'
                          "
                          variant="soft"
                          size="xs"
                          class="font-semibold text-2xs"
                        >
                          {{
                            goal.status === 'COMPLETED'
                              ? t('page_detail_status_done')
                              : goal.status === 'ARCHIVED'
                                ? t('page_detail_status_archived')
                                : t('page_detail_status_active')
                          }}
                        </UBadge>
                      </div>
                    </div>
                  </div>
                </UCard>

                <!-- Empty State for Sidebar -->
                <UCard v-else :ui="{ body: 'p-4 sm:p-5' }">
                  <p class="text-sm font-medium text-highlighted">
                    {{ t('page_detail_no_goals') }}
                  </p>
                  <p class="mt-1 text-sm text-muted">{{ t('page_detail_no_goals_hint') }}</p>
                  <UButton
                    color="neutral"
                    variant="outline"
                    size="sm"
                    class="mt-3"
                    @click="openEditModal"
                  >
                    {{ t('page_detail_link_goal') }}
                  </UButton>
                </UCard>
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
        <UiSaveModal
          v-model:open="isDeleteModalOpen"
          :saving="deleting"
          :title="t('page_delete_title')"
        >
          <template #body>
            <p>
              {{ deleteConfirmParts[0] }}<strong>{{ event?.title }}</strong
              >{{ deleteConfirmParts[1] }}
              {{ t('page_delete_desc') }}
            </p>
          </template>
          <template #footer>
            <UButton color="neutral" variant="outline" @click="isDeleteModalOpen = false">
              {{ t('page_cancel') }}
            </UButton>
            <UButton color="error" :loading="deleting" @click="() => void deleteEvent()">
              {{ $t({ key: 'a11y_delete', ns: 'common' }) }}
            </UButton>
          </template>
        </UiSaveModal>
      </template>
    </UDashboardPanel>
  </NuxtLayout>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import EventForm from '~/components/events/EventForm.vue'
  import RacePlanCard from '~/components/events/RacePlanCard.vue'
  import PublicEventLanding from '~/components/events/PublicEventLanding.vue'
  import { eventTypeLabel } from '~/utils/event-labels'

  const { errorText } = useServerMessage()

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
  const layoutName = computed(() => (isUuid.value ? 'default' : 'public'))
  const campaignSlug = computed(() => {
    const value = route.query.campaign
    return typeof value === 'string' ? value : null
  })

  const event = usePageState<any>(`event:${route.params.id}:event`, () => null)
  const loading = usePageLoading(`event:${route.params.id}`)
  const fetchPage = usePageFetch()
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
      title: event.value.title,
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
      event.value = await fetchPage(`/api/events/${id}`)
    } catch (e: any) {
      if (import.meta.server) throw e
      error.value = errorText(e) || t.value('page_detail_load_failed')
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
    if (!event.value || deleting.value) return

    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/events/${event.value.id}`, {
        method: 'DELETE',
        timeout: 60_000
      })

      isDeleteModalOpen.value = false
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
    }
  }

  function formatLocation(event: any) {
    const parts = []
    if (event.city) parts.push(event.city)
    if (event.country) parts.push(event.country)
    if (parts.length === 0 && event.location) return event.location
    return parts.join(',\u00A0')
  }

  function getPriorityBadgeClass(priority: string) {
    const baseClass = 'shrink-0 px-3 py-1 rounded-full text-xs font-semibold'
    switch (priority) {
      case 'A':
        return `${baseClass} bg-warning/10 text-warning`
      case 'B':
        return `${baseClass} bg-info/10 text-info`
      default:
        return `${baseClass} bg-elevated text-default`
    }
  }

  await usePageLoad(`event:${route.params.id}`, fetchEvent)

  watch(
    () => route.params.id,
    (newId, oldId) => {
      if (!newId || newId === oldId) return
      fetchEvent()
    }
  )
</script>
