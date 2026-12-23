<template>
  <UDashboardPanel id="events">
    <template #header>
      <UDashboardNavbar :title="tr('events_page_title', 'Events')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex gap-3">
            <UButton
              color="primary"
              variant="solid"
              icon="i-heroicons-plus"
              size="sm"
              class="font-black uppercase tracking-widest text-[10px]"
              @click="
                () => {
                  void openCreateModal()
                }
              "
            >
              <span class="hidden sm:inline">{{ tr('events_add', 'Add Event') }}</span>
              <span class="sm:hidden">{{ tr('events_add_short', 'Add') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-0 sm:p-6 space-y-4 sm:space-y-6">
        <!-- Page Header -->
        <div class="px-4 sm:px-0">
          <h1 class="text-4xl font-black text-gray-900 dark:text-white uppercase tracking-tight">
            {{ tr('events_page_title', 'Events') }}
          </h1>
          <p
            class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-[0.2em] mt-1 italic"
          >
            {{ tr('events_subtitle', 'Training Milestones & Racing Calendar') }}
          </p>
        </div>

        <!-- Events List -->
        <EventTable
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
        :title="
          editingEvent
            ? tr('events_edit_title', 'Edit Event')
            : tr('events_add_title', 'Add New Event')
        "
        :description="
          editingEvent
            ? tr('events_edit_desc', 'Update event details.')
            : tr('events_add_desc', 'Create a new race or event record.')
        "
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
      <UModal
        v-model:open="isDeleteModalOpen"
        title="Delete Event"
        description="Are you sure you want to delete this event? This action cannot be undone."
      >
        <template #body>
          <div class="space-y-4">
            <p>
              Are you sure you want to delete <strong>{{ eventToDelete?.title }}</strong
              >?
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
                >Cancel</UButton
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
                >Delete</UButton
              >
            </div>
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import EventForm from '~/components/events/EventForm.vue'
  import EventTable from '~/components/events/EventTable.vue'

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  const { t } = useTranslate('activities')
  const tr = (key: string, fallback: string) => {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key)
    return translated === key ? fallback : translated
  }

  useHead({
    title: () => tr('events_page_title', 'Events'),
    meta: [{ name: 'description', content: 'Manage your racing calendar and training milestones.' }]
  })

  const toast = useToast()
  const loading = ref(true)
  const events = ref<any[]>([])
  const isEventFormOpen = ref(false)
  const editingEvent = ref<any>(null)
  const isDeleteModalOpen = ref(false)
  const eventToDelete = ref<any>(null)
  const deleting = ref(false)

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
    const today = new Date().toISOString().slice(0, 10)
    const day = (event: any) => String(event.date).slice(0, 10)
    const upcoming = items.filter((event) => day(event) >= today)
    const past = items.filter((event) => day(event) < today)
    return [
      ...upcoming.sort((a, b) => day(a).localeCompare(day(b))),
      ...past.sort((a, b) => day(b).localeCompare(day(a)))
    ]
  }

  async function fetchEvents() {
    loading.value = true
    try {
      const data = await $fetch<any, string & {}>('/api/events')
      events.value = sortUpcomingFirst(data)
    } catch (error) {
      console.error('Error fetching events:', error)
      toast.add({
        title: 'Error',
        description: 'Failed to load events',
        color: 'error'
      })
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
      title: 'Success',
      description: editingEvent.value ? 'Event updated successfully' : 'Event created successfully',
      color: 'success'
    })
  }

  function confirmDeleteEvent(event: any) {
    eventToDelete.value = event
    isDeleteModalOpen.value = true
  }

  async function deleteEvent() {
    if (!eventToDelete.value) return

    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/events/${eventToDelete.value.id}`, {
        method: 'DELETE'
      })

      toast.add({
        title: 'Success',
        description: 'Event deleted successfully',
        color: 'success'
      })
      fetchEvents()
    } catch (error) {
      console.error('Error deleting event:', error)
      toast.add({
        title: 'Error',
        description: 'Failed to delete event',
        color: 'error'
      })
    } finally {
      deleting.value = false
      isDeleteModalOpen.value = false
      eventToDelete.value = null
    }
  }

  function navigateToEvent(id: string) {
    navigateTo(`/events/${id}`)
  }

  onMounted(() => {
    fetchEvents()
  })
</script>
