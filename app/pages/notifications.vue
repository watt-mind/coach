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
              icon="i-heroicons-check-circle"
              @click="
                () => {
                  void handleMarkAllRead()
                }
              "
            />
            <UButton
              :aria-label="$t({ key: 'a11y_refresh', ns: 'common' })"
              icon="i-heroicons-arrow-path"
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
      <div class="p-0 sm:p-6 max-w-4xl mx-auto space-y-0 sm:space-y-4 pb-24">
        <UAlert
          v-if="error"
          color="error"
          variant="soft"
          icon="i-heroicons-exclamation-circle"
          :title="error"
          :description="tr('notifications_load_error_desc', 'Notifications could not be loaded.')"
          class="mb-4 mx-4 sm:mx-0"
        >
          <template #actions>
            <UButton
              color="error"
              variant="soft"
              size="xs"
              icon="i-heroicons-arrow-path"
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

        <div v-if="loading && notifications.length === 0" class="flex flex-col gap-0 sm:gap-4">
          <USkeleton v-for="i in 5" :key="i" class="h-24 w-full rounded-none sm:rounded-xl" />
        </div>

        <div
          v-else-if="notifications.length === 0 && !error"
          class="py-24 text-center px-4 sm:px-0"
        >
          <UIcon
            name="i-heroicons-bell-slash"
            class="w-16 h-16 text-gray-200 dark:text-gray-800 mx-auto mb-4"
          />
          <h2 class="text-xl font-bold text-gray-900 dark:text-white">
            {{ tr('notifications_empty_title', 'All caught up!') }}
          </h2>
          <p class="text-gray-500 mt-2">
            {{ tr('notifications_empty_desc', "You don't have any notifications right now.") }}
          </p>
        </div>

        <div v-else class="space-y-0 sm:space-y-3">
          <UCard
            v-for="notification in notifications"
            :key="notification.id"
            :ui="mobileListCardUi"
            class="transition-all cursor-pointer hover:ring-2 hover:ring-primary-500/50"
            :class="{
              'bg-primary-50/20 dark:bg-primary-900/5 ring-1 ring-primary-100 dark:ring-primary-900/50':
                !notification.read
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
                :class="
                  notification.read
                    ? 'bg-gray-100 dark:bg-gray-800 text-gray-500'
                    : 'bg-primary-100 dark:bg-primary-900/50 text-primary-600 dark:text-primary-400'
                "
              >
                <UIcon :name="notification.icon || 'i-heroicons-bell'" class="w-5 h-5" />
              </div>

              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2 mb-1">
                  <h3 class="text-base font-bold text-gray-900 dark:text-white truncate">
                    {{ notification.title }}
                  </h3>
                  <span class="text-xs text-gray-500 dark:text-gray-400 shrink-0">
                    {{ formatDate(notification.createdAt, 'MMM d, p') }}
                  </span>
                </div>
                <p class="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
                  {{ notification.message }}
                </p>

                <div class="mt-3 flex items-center gap-4">
                  <UButton
                    v-if="notification.link"
                    :label="tr('notifications_view_details', 'View Details')"
                    variant="link"
                    size="xs"
                    :padded="false"
                    class="font-bold"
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
                <div class="w-3 h-3 bg-primary-500 rounded-full shadow-sm animate-pulse" />
              </div>
            </div>
          </UCard>

          <div v-if="total > limit" class="flex justify-center pt-8 px-4 sm:px-0">
            <UPagination v-model:page="page" :total="total" :items-per-page="limit" />
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
