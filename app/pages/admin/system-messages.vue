<template>
  <UDashboardPanel
    ><template #header
      ><UDashboardNavbar title="System Messages"
        ><template #leading><UDashboardSidebarCollapse /></template
        ><template #right>
          <UButton
            icon="i-ph-plus-bold"
            label="New Message"
            color="primary"
            @click="
              () => {
                void openCreateModal()
              }
            " /></template></UDashboardNavbar></template
    ><template #body>
      <div>
        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-default">
              <thead class="bg-muted">
                <tr>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    Title
                  </th>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    Type
                  </th>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    Status
                  </th>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    Dismissals
                  </th>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    Created
                  </th>
                  <th scope="col" class="relative px-4 py-3">
                    <span class="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <tr v-if="messages.length === 0">
                  <td colspan="6" class="px-4 py-12 text-center text-sm text-muted">
                    No system messages found.
                  </td>
                </tr>
                <tr v-for="msg in messages" :key="msg.id" class="hover:bg-muted transition-colors">
                  <td class="px-4 py-4 whitespace-nowrap text-sm font-medium text-highlighted">
                    {{ msg.title }}
                  </td>
                  <td class="px-4 py-4 whitespace-nowrap text-sm">
                    <UBadge :color="getTypeColor(msg.type) as any" variant="subtle">{{
                      msg.type
                    }}</UBadge>
                  </td>
                  <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                    <UBadge :color="msg.isActive ? 'success' : 'neutral'" variant="subtle">{{
                      msg.isActive ? 'Active' : 'Inactive'
                    }}</UBadge>
                  </td>
                  <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                    {{ msg.dismissals }}
                  </td>
                  <td class="px-4 py-4 whitespace-nowrap text-sm text-muted">
                    {{ formatDate(msg.createdAt) }}
                  </td>
                  <td class="px-4 py-4 whitespace-nowrap text-right text-sm font-medium">
                    <div class="flex justify-end gap-2">
                      <UButton
                        aria-label="Edit"
                        color="neutral"
                        variant="ghost"
                        icon="i-ph-note-pencil-bold"
                        @click="
                          () => {
                            void openEditModal(msg)
                          }
                        "
                      />
                      <UButton
                        aria-label="Delete"
                        color="error"
                        variant="ghost"
                        icon="i-ph-trash-bold"
                        @click="
                          () => {
                            void deleteMessage(msg.id)
                          }
                        "
                      />
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <UModal
        v-model:open="isModalOpen"
        :title="editingId ? 'Edit System Message' : 'Create System Message'"
        description="Manage system-wide messages that are displayed to all users or specific groups."
      >
        <template #body>
          <UForm id="system-message-form" :state="state" :schema="schema" @submit="onSubmit">
            <div class="space-y-5">
              <UFormField label="Title" name="title" required>
                <UInput
                  v-model="state.title"
                  class="w-full"
                  placeholder="e.g., System Maintenance"
                />
              </UFormField>

              <UFormField label="Content" name="content" required>
                <UTextarea
                  v-model="state.content"
                  :rows="4"
                  class="w-full"
                  placeholder="Enter the message content here..."
                />
              </UFormField>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <UFormField label="Target URL (Optional)" name="targetUrl">
                  <UInput
                    v-model="state.targetUrl"
                    class="w-full"
                    placeholder="https://example.com"
                  />
                </UFormField>

                <UFormField label="Action Button Label (Optional)" name="actionLabel">
                  <UInput
                    v-model="state.actionLabel"
                    class="w-full"
                    placeholder="e.g., Subscribe Now"
                  />
                </UFormField>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <UFormField label="Type" name="type" required>
                  <USelect
                    v-model="state.type"
                    :items="['INFO', 'WARNING', 'ERROR', 'SUCCESS', 'ADVERT', 'SHARE']"
                    class="w-full"
                  />
                </UFormField>

                <UFormField label="Expires At" name="expiresAt">
                  <UInput v-model="state.expiresAt" type="datetime-local" class="w-full" />
                  <p class="text-xs text-muted mt-1">Leave empty for no expiration</p>
                </UFormField>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <UFormField label="Minimum User Age (Days)" name="minUserAgeDays">
                  <UInput
                    v-model="state.minUserAgeDays"
                    type="number"
                    min="0"
                    class="w-full"
                    placeholder="e.g., 7"
                  />
                  <p class="text-xs text-muted mt-1">
                    Only show to users registered for at least this many days
                  </p>
                </UFormField>

                <UFormField name="isActive" class="flex items-end pb-1">
                  <UCheckbox v-model="state.isActive" label="Active" />
                </UFormField>
              </div>
            </div> </UForm></template
        ><template #footer>
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isModalOpen = false
              }
            "
            >Cancel</UButton
          >
          <UButton type="submit" form="system-message-form" color="primary" :loading="saving"
            >Save Message</UButton
          >
        </template>
      </UModal>
    </template></UDashboardPanel
  >
</template>

<script setup lang="ts">
  import { format } from 'date-fns'
  import { z } from 'zod'

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const { formatDate } = useFormat()
  const {
    data: messagesData,
    pending,
    refresh
  } = (await (useFetch as any)('/api/admin/system-messages')) as any
  const messages = computed(() =>
    (messagesData.value?.messages || []).map((m: any) => ({
      ...m,
      dismissals: m._count?.dismissals || 0
    }))
  )

  const isModalOpen = ref(false)
  let originalExpiry: string | null = null
  const expiryField = (instant: string) => format(new Date(instant), "yyyy-MM-dd'T'HH:mm")
  const editingId = ref<string | null>(null)
  const saving = ref(false)
  const toast = useToast()

  const state = reactive({
    title: '',
    content: '',
    type: 'INFO' as 'INFO' | 'WARNING' | 'ERROR' | 'SUCCESS' | 'ADVERT' | 'SHARE',
    isActive: true,
    expiresAt: undefined as string | undefined,
    targetUrl: undefined as string | undefined,
    actionLabel: undefined as string | undefined,
    minUserAgeDays: 0
  })

  const schema = z.object({
    title: z.string().min(1),
    content: z.string().min(1),
    type: z.enum(['INFO', 'WARNING', 'ERROR', 'SUCCESS', 'ADVERT', 'SHARE']),
    isActive: z.boolean(),
    expiresAt: z.string().optional(),
    targetUrl: z
      .union([z.string().url(), z.literal('')])
      .optional()
      .nullable(),
    actionLabel: z.string().optional().nullable(),
    minUserAgeDays: z.number().min(0)
  })

  function openCreateModal() {
    editingId.value = null
    originalExpiry = null
    state.title = ''
    state.content = ''
    state.type = 'INFO'
    state.isActive = true
    state.expiresAt = undefined
    state.targetUrl = undefined
    state.actionLabel = undefined
    state.minUserAgeDays = 0
    isModalOpen.value = true
  }

  function openEditModal(row: any) {
    editingId.value = row.id
    state.title = row.title
    state.content = row.content
    state.type = row.type
    state.isActive = row.isActive
    state.targetUrl = row.targetUrl
    state.actionLabel = row.actionLabel
    state.minUserAgeDays = row.minUserAgeDays || 0
    originalExpiry = row.expiresAt ?? null
    state.expiresAt = originalExpiry ? expiryField(originalExpiry) : undefined
    isModalOpen.value = true
  }

  async function deleteMessage(id: string) {
    if (!confirm('Are you sure?')) return
    try {
      await $fetch<any, string & {}>(`/api/admin/system-messages/${id}`, { method: 'DELETE' })
      refresh()
      toast.add({ title: 'Message deleted', color: 'success' })
    } catch (e: any) {
      console.error(e)
      toast.add({
        title: 'Error deleting message',
        description: e?.data?.message || e?.message || 'Failed to delete message',
        color: 'error'
      })
    }
  }

  function getTypeColor(type: string) {
    switch (type) {
      case 'INFO':
        return 'info'
      case 'WARNING':
        return 'warning'
      case 'ERROR':
        return 'error'
      case 'SUCCESS':
        return 'success'
      case 'ADVERT':
        return 'warning'
      case 'SHARE':
        return 'primary'
      default:
        return 'neutral'
    }
  }

  async function onSubmit(event: any) {
    saving.value = true
    try {
      const payload = { ...event.data }
      // Ensure ISO string if present
      if (payload.expiresAt) {
        payload.expiresAt =
          originalExpiry && payload.expiresAt === expiryField(originalExpiry)
            ? originalExpiry
            : new Date(payload.expiresAt).toISOString()
      } else {
        payload.expiresAt = null
      }

      if (editingId.value) {
        await $fetch<any, string & {}>(`/api/admin/system-messages/${editingId.value}`, {
          method: 'PUT',
          body: payload
        })
      } else {
        await $fetch<any, string & {}>('/api/admin/system-messages', {
          method: 'POST',
          body: payload
        })
      }
      isModalOpen.value = false
      refresh()
      toast.add({ title: 'Saved successfully' })
    } catch (e) {
      console.error(e)
      toast.add({ title: 'Error saving', color: 'error' })
    } finally {
      saving.value = false
    }
  }
</script>
