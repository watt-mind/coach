<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  definePageMeta({
    middleware: 'auth'
  })

  const { t } = useTranslate('dashboard')
  const tr = (key: string, fallback: string) => {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key)
    return translated === key ? fallback : translated
  }

  const notificationStore = useNotificationStore()
  const notificationText = useNotificationText()
  const { notifications, loading, isLoaded, total, unreadCount, error, page } =
    storeToRefs(notificationStore)

  const limit = 20

  await usePageLoad('notifications', () => notificationStore.fetchNotifications(1, limit))

  // The bell in the menu shows the same list, and there it is the latest ones
  onBeforeUnmount(async () => {
    if (page.value <= 1) return
    await notificationStore.fetchNotifications(1, limit)
    // After a failure the next reload still asks for the latest ones
    if (error.value) page.value = 1
  })

  async function handleMarkRead(id: string) {
    await notificationStore.markAsRead(id)
  }

  async function handleMarkAllRead() {
    await notificationStore.markAllAsRead()
  }

  async function handleNotificationClick(n: any) {
    await handleMarkRead(n.id)
    if (n.link) {
      navigateTo(n.link)
    }
  }

  const { formatDate } = useFormat()

  useHead({ title: () => tr('navbar_notifications', 'Notifications') })
</script>

<template>
  <UDashboardPanel id="notifications">
    <template #header>
      <UDashboardNavbar
        :title="tr('navbar_notifications', 'Notifications')"
        :ui="{ title: 'hidden!' }"
      >
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-3">
            <UButton
              v-if="unreadCount > 0"
              :loading="notificationStore.markingAll"
              :aria-label="tr('notifications_mark_all_read', 'Mark all as read')"
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-ph-check-circle-bold"
              @click="
                () => {
                  void handleMarkAllRead()
                }
              "
            >
              <span class="hidden sm:inline">{{
                tr('notifications_mark_all_read', 'Mark all as read')
              }}</span>
            </UButton>
            <UButton
              :aria-label="$t({ key: 'a11y_refresh', ns: 'common' })"
              icon="i-ph-arrows-clockwise-bold"
              color="neutral"
              variant="ghost"
              :loading="isLoaded && loading"
              @click="
                () => {
                  void notificationStore.fetchNotifications(page, limit)
                }
              "
            />
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="w-full max-w-4xl mx-auto space-y-3 sm:space-y-4">
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
          {{ tr('navbar_notifications', 'Notifications') }}
        </h1>

        <UAlert
          v-if="error"
          color="error"
          variant="soft"
          icon="i-ph-warning-circle-bold"
          :title="error"
          :description="tr('notifications_load_error_desc', 'Notifications could not be loaded.')"
          class="mb-4 mx-4 sm:mx-0"
        >
          <template #actions>
            <UButton
              color="error"
              variant="soft"
              size="xs"
              icon="i-ph-arrows-clockwise-bold"
              @click="
                () => {
                  void notificationStore.retry()
                }
              "
            >
              {{ tr('notifications_retry', 'Retry') }}
            </UButton>
          </template>
        </UAlert>

        <div v-if="!isLoaded && !error" class="flex flex-col gap-3 sm:gap-4">
          <USkeleton v-for="i in 5" :key="i" class="h-24 w-full rounded-xl" />
        </div>

        <UiEmptyState
          v-else-if="notifications.length === 0 && !error"
          icon="i-ph-bell-slash-bold"
          :title="tr('notifications_empty_title', 'All caught up!')"
          :description="
            tr('notifications_empty_desc', 'You don\'t have any notifications right now.')
          "
        />

        <div v-else>
          <UCard :ui="{ body: 'p-0 sm:p-0' }" class="overflow-hidden">
            <ul class="divide-y divide-default">
              <li
                v-for="notification in notifications"
                :key="notification.id"
                class="flex items-start"
              >
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
                  @click="
                    () => {
                      void handleNotificationClick(notification)
                    }
                  "
                >
                  <span
                    class="flex size-9 shrink-0 items-center justify-center rounded-lg"
                    :class="
                      notification.read ? 'bg-muted text-toned' : 'bg-primary/10 text-primary'
                    "
                  >
                    <UIcon :name="notification.icon || 'i-ph-bell-bold'" class="size-5" />
                  </span>
                  <span class="min-w-0 flex-1">
                    <span
                      class="block text-sm text-highlighted"
                      :class="notification.read ? 'font-medium' : 'font-semibold'"
                    >
                      <span v-if="!notification.read" class="sr-only"
                        >{{ $t({ key: 'unread', ns: 'a11y' }) }}:
                      </span>
                      {{ notificationText(notification.title) }}
                    </span>
                    <span class="mt-0.5 block text-sm text-toned">{{
                      notificationText(notification.message)
                    }}</span>
                    <span class="mt-1 block text-xs text-muted">
                      {{ formatDate(notification.createdAt, 'MMM d, p') }}
                    </span>
                  </span>
                </button>
                <UButton
                  v-if="!notification.read"
                  :aria-label="tr('notifications_mark_read', 'Mark as read')"
                  :title="tr('notifications_mark_read', 'Mark as read')"
                  icon="i-ph-check-bold"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  class="m-2 shrink-0 max-lg:size-11 max-lg:justify-center"
                  @click="
                    () => {
                      void handleMarkRead(notification.id)
                    }
                  "
                />
              </li>
            </ul>
          </UCard>

          <div v-if="total > limit" class="flex justify-center pt-6">
            <UPagination
              :page="page"
              :total="total"
              :items-per-page="limit"
              @update:page="(next) => notificationStore.fetchNotifications(next, limit)"
            />
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
