<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const tr = (key: string, fallback: string) => {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key)
    return translated === key ? fallback : translated
  }

  const notificationStore = useNotificationStore()
  const { notifications, unreadCount, loading, error } = storeToRefs(notificationStore)
  useUserRuns()

  const isOpen = ref(false)

  onMounted(() => {
    notificationStore.fetchNotifications()
  })

  async function handleNotificationClick(notification: any) {
    await notificationStore.markAsRead(notification.id)
    if (notification.link) {
      navigateTo(notification.link)
      isOpen.value = false
    }
  }

  const { formatDate } = useFormat()
</script>

<template>
  <UPopover v-model:open="isOpen" :content="{ align: 'end', side: 'bottom', sideOffset: 8 }">
    <UButton
      icon="i-heroicons-bell"
      color="neutral"
      variant="outline"
      size="sm"
      class="font-semibold"
      :aria-label="t('navbar_notifications')"
    >
      <span class="hidden md:inline">{{ t('navbar_notifications') }}</span>
      <template v-if="unreadCount > 0" #trailing>
        <UBadge color="error" size="xs" :ui="{ base: 'rounded-full' }" class="-ml-1">
          {{ unreadCount > 9 ? '9+' : unreadCount }}
        </UBadge>
      </template>
    </UButton>

    <template #content>
      <div class="flex flex-col w-80 sm:w-96 max-h-[32rem]">
        <div
          class="p-4 border-b border-default flex items-center justify-between bg-default sticky top-0 z-10 rounded-t-lg"
        >
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('navbar_notifications') }}
          </h3>
          <UButton
            v-if="unreadCount > 0"
            variant="link"
            size="xs"
            color="primary"
            :padded="false"
            @click="
              () => {
                void notificationStore.markAllAsRead()
              }
            "
          >
            {{ tr('notifications_mark_all_read', 'Mark all as read') }}
          </UButton>
        </div>

        <div class="flex-1 overflow-y-auto bg-default">
          <div v-if="error" class="p-4">
            <UAlert
              color="error"
              variant="soft"
              icon="i-heroicons-exclamation-circle"
              :title="error"
              :description="
                tr('notifications_dropdown_load_error_desc', 'Could not load notifications.')
              "
            >
              <template #actions>
                <UButton
                  color="error"
                  variant="soft"
                  size="xs"
                  icon="i-heroicons-arrow-path"
                  @click="
                    () => {
                      void notificationStore.fetchNotifications()
                    }
                  "
                >
                  {{ tr('notifications_retry', 'Retry') }}
                </UButton>
              </template>
            </UAlert>
          </div>

          <div v-else-if="loading && notifications.length === 0" class="p-8 flex justify-center">
            <UIcon name="i-heroicons-arrow-path" class="w-6 h-6 animate-spin text-dimmed" />
          </div>

          <div v-else-if="notifications.length === 0 && !error" class="p-12 text-center">
            <UIcon
              name="i-heroicons-bell-slash"
              class="w-12 h-12 text-gray-200 dark:text-gray-800 mx-auto mb-3"
            />
            <p class="text-sm text-muted font-medium">
              {{ tr('notifications_dropdown_empty', 'No notifications yet') }}
            </p>
          </div>

          <div v-else class="divide-y divide-default">
            <div
              v-for="notification in notifications"
              :key="notification.id"
              class="relative p-4 transition-colors cursor-pointer hover:bg-muted/50 flex gap-3 items-start"
              :class="{ 'bg-primary-50/30 dark:bg-primary-900/10': !notification.read }"
              @click="
                () => {
                  void handleNotificationClick(notification)
                }
              "
            >
              <div
                class="mt-1 flex items-center justify-center w-8 h-8 rounded-full shrink-0"
                :class="
                  notification.read
                    ? 'bg-elevated text-muted'
                    : 'bg-primary-100 dark:bg-primary-900/50 text-primary-600 dark:text-primary-400'
                "
              >
                <UIcon :name="notification.icon || 'i-heroicons-bell'" class="w-4 h-4" />
              </div>

              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-sm font-semibold text-highlighted truncate">
                    {{ notification.title }}
                  </p>
                  <span class="text-2xs text-muted shrink-0">
                    {{ formatDate(notification.createdAt, 'MMM d, HH:mm') }}
                  </span>
                </div>
                <p class="mt-1 text-xs text-toned line-clamp-2 leading-relaxed">
                  {{ notification.message }}
                </p>
              </div>

              <div v-if="!notification.read" class="absolute top-4 right-2">
                <div class="w-2 h-2 bg-primary-500 rounded-full shadow-sm" />
              </div>
            </div>
          </div>
        </div>

        <div class="p-3 border-t border-default bg-muted/50 text-center rounded-b-lg">
          <UButton
            to="/notifications"
            variant="ghost"
            color="neutral"
            size="xs"
            class="w-full justify-center"
            @click="
              () => {
                isOpen = false
              }
            "
          >
            {{ tr('notifications_view_all', 'View all notifications') }}
          </UButton>
        </div>
      </div>
    </template>
  </UPopover>
</template>
