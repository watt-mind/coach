<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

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
  const { notifications, loading, total, unreadCount, error } = storeToRefs(notificationStore)

  const page = ref(1)
  const limit = 20

  onMounted(() => {
    notificationStore.fetchNotifications(page.value, limit)
  })

  watch(page, () => {
    notificationStore.fetchNotifications(page.value, limit)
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
      <UDashboardNavbar :title="tr('navbar_notifications', 'Notifications')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-3">
            <UButton
              v-if="unreadCount > 0"
              :label="tr('notifications_mark_all_read', 'Mark all as read')"
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-ph-check-circle-bold"
              @click="
                () => {
                  void handleMarkAllRead()
                }
              "
            />
            <UButton
              :aria-label="$t({ key: 'a11y_refresh', ns: 'common' })"
              icon="i-ph-arrows-clockwise-bold"
              color="neutral"
              variant="ghost"
              :loading="loading"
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
      <div class="max-w-4xl mx-auto space-y-3 sm:space-y-4">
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
                  void notificationStore.fetchNotifications(page, limit)
                }
              "
            >
              {{ tr('notifications_retry', 'Retry') }}
            </UButton>
          </template>
        </UAlert>

        <div v-if="loading && notifications.length === 0" class="flex flex-col gap-3 sm:gap-4">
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

        <div v-else class="space-y-3 sm:space-y-3">
          <UCard
            v-for="notification in notifications"
            :key="notification.id"
            data-mouse-shortcut
            :ui="mobileListCardUi"
            class="transition-all cursor-pointer hover:ring-2 hover:ring-primary/25"
            :class="{
              'ring-accented': !notification.read
            }"
            @click="
              () => {
                void handleNotificationClick(notification)
              }
            "
          >
            <div class="flex gap-4 items-start">
              <div
                class="flex items-center justify-center w-10 h-10 rounded-full shrink-0"
                :class="notification.read ? 'bg-elevated text-muted' : 'bg-primary/10 text-primary'"
              >
                <UIcon :name="notification.icon || 'i-ph-bell-bold'" class="w-5 h-5" />
              </div>

              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2 mb-1">
                  <h2 class="text-base font-semibold text-highlighted truncate">
                    <button
                      type="button"
                      class="max-w-full truncate text-left"
                      @click.stop="handleNotificationClick(notification)"
                    >
                      {{ notification.title }}
                    </button>
                  </h2>
                  <span class="text-xs text-muted shrink-0">
                    {{ formatDate(notification.createdAt, 'MMM d, p') }}
                  </span>
                </div>
                <p class="text-sm text-toned leading-relaxed">
                  {{ notification.message }}
                </p>

                <div class="mt-3 flex items-center gap-4">
                  <UButton
                    v-if="notification.link"
                    :label="tr('notifications_view_details', 'View Details')"
                    variant="link"
                    size="xs"
                    :padded="false"
                    class="font-semibold"
                  />
                  <UButton
                    v-if="!notification.read"
                    :label="tr('notifications_mark_read', 'Mark as read')"
                    variant="link"
                    color="neutral"
                    size="xs"
                    :padded="false"
                    @click.stop="handleMarkRead(notification.id)"
                  />
                </div>
              </div>

              <div v-if="!notification.read" class="shrink-0 pt-1">
                <div class="w-3 h-3 bg-primary rounded-full animate-pulse" />
                <span class="sr-only">{{ $t({ key: 'unread', ns: 'a11y' }) }}</span>
              </div>
            </div>
          </UCard>

          <div v-if="total > limit" class="flex justify-center pt-8 px-1 sm:px-0">
            <UPagination v-model:page="page" :total="total" :items-per-page="limit" />
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
