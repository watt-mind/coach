<template>
  <UDashboardPanel id="events">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('page_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex gap-3">
            <UButton
              color="primary"
              variant="solid"
              icon="i-ph-plus-bold"
              size="sm"
              @click="
                () => {
                  void openCreateModal()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('page_add') }}</span>
              <span class="sm:hidden">{{ t('page_add_short') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4 sm:space-y-6">
        <!-- Page Header -->
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('page_title') }}
          </h1>
        </div>

        <!-- Events List -->
        <div v-if="loadFailed" role="alert" class="space-y-3">
          <p>{{ t('page_toast_load_failed') }}</p>
          <UButton @click="fetchEvents">{{ $t({ key: 'retry', ns: 'common' }) }}</UButton>
        </div>
        <EventTable
          v-else
          v-model:current-page="currentPage"
          :events="paginatedEvents"
          :loading="loading"
          :total-events="events.length"
          @navigate="navigateToEvent"
          @create="openCreateModal"
          @edit="openEditModal"
          @delete="confirmDeleteEvent"
        />
      </div>

      <!-- Event Form Modal -->
      <UModal
        v-model:open="isEventFormOpen"
        :title="editingEvent ? t('page_edit_title') : t('page_add_title')"
        :description="editingEvent ? t('page_edit_desc') : t('page_add_desc')"
      >
        <template #body>
          <EventForm
            :initial-data="editingEvent"
            @success="onEventSaved"
            @cancel="isEventFormOpen = false"
          />
        </template>
      </UModal>

      <!-- Delete Confirmation Modal -->
      <UiSaveModal
        v-model:open="isDeleteModalOpen"
        :saving="deleting"
        :title="t('page_delete_title')"
        :description="t('page_delete_desc')"
      >
        <template #body>
          <div class="space-y-4">
            <p>
              {{ deleteConfirmParts[0] }}<strong>{{ eventToDelete?.title }}</strong
              >{{ deleteConfirmParts[1] }}
            </p>
            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                variant="outline"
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
      </UiSaveModal>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import EventForm from '~/components/events/EventForm.vue'
  import EventTable from '~/components/events/EventTable.vue'
  import { eventLastDay } from '#shared/event-dates'

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  const { t } = useTranslate('events')

  useHead(
    computed(() => ({
      title: t.value('page_title'),
      meta: [{ name: 'description', content: t.value('page_meta_description') }]
    }))
  )

  const toast = useToast()
  const { today } = useLocalDay()
  const loadFailed = ref(false)
  const loading = usePageLoading('events')
  const fetchPage = usePageFetch()
  const events = usePageState<any[]>('events', () => [])
  const isEventFormOpen = ref(false)
  const editingEvent = ref<any>(null)
  const isDeleteModalOpen = ref(false)
  const eventToDelete = ref<any>(null)
  const deleting = ref(false)

  // The title is rendered in bold, so split the sentence around it.
  const deleteConfirmParts = computed(() =>
    t.value('page_delete_confirm', { title: '\u0000' }).split('\u0000')
  )

  // Pagination
  const currentPage = ref(1)
  const itemsPerPage = 20

  const paginatedEvents = computed(() => {
    const start = (currentPage.value - 1) * itemsPerPage
    const end = start + itemsPerPage
    return events.value.slice(start, end)
  })

  // The next race comes first; past events follow, most recent first.
  function sortUpcomingFirst(items: any[]) {
    const day = (event: any) => String(event.date).slice(0, 10)
    const upcoming = items.filter((event) => eventLastDay(event) >= today.value)
    const past = items.filter((event) => eventLastDay(event) < today.value)
    return [
      ...upcoming.sort((a, b) => day(a).localeCompare(day(b))),
      ...past.sort((a, b) => day(b).localeCompare(day(a)))
    ]
  }

  // A race that ended at midnight moves behind the upcoming ones.
  watch(today, () => {
    events.value = sortUpcomingFirst(events.value)
  })

  async function fetchEvents() {
    loading.value = true
    loadFailed.value = false
    try {
      const data = await fetchPage('/api/events')
      events.value = sortUpcomingFirst(data)
      currentPage.value = Math.min(
        currentPage.value,
        Math.max(1, Math.ceil(events.value.length / itemsPerPage))
      )
    } catch (error) {
      if (import.meta.server) throw error
      loadFailed.value = true
    } finally {
      loading.value = false
    }
  }

  function openCreateModal() {
    editingEvent.value = null
    isEventFormOpen.value = true
  }

  function openEditModal(event: any) {
    editingEvent.value = event
    isEventFormOpen.value = true
  }

  function onEventSaved() {
    isEventFormOpen.value = false
    fetchEvents()
    toast.add({
      title: t.value('page_toast_success'),
      description: editingEvent.value
        ? t.value('page_toast_updated')
        : t.value('page_toast_created'),
      color: 'success'
    })
  }

  function confirmDeleteEvent(event: any) {
    eventToDelete.value = event
    isDeleteModalOpen.value = true
  }

  async function deleteEvent() {
    if (!eventToDelete.value || deleting.value) return

    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/events/${eventToDelete.value.id}`, {
        method: 'DELETE',
        timeout: 60_000
      })

      isDeleteModalOpen.value = false
      eventToDelete.value = null
      toast.add({
        title: t.value('page_toast_success'),
        description: t.value('page_toast_deleted'),
        color: 'success'
      })
      fetchEvents()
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

  function navigateToEvent(id: string) {
    navigateTo(`/events/${id}`)
  }

  await usePageLoad('events', fetchEvents)
</script>
