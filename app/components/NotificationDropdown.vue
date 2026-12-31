<script setup lang="ts">
  import { useMounted } from '@vueuse/core'

  const { t, tr } = useResolvedTranslate('dashboard')

  const notificationStore = useNotificationStore()
  const notificationText = useNotificationText()
  const {
    notifications,
    unreadCount: liveUnreadCount,
    loading,
    error
  } = storeToRefs(notificationStore)
  // The server knows no count, and it can arrive before this button is hydrated.
  const isMounted = useMounted()
  const unreadCount = computed(() => (isMounted.value ? liveUnreadCount.value : 0))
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
      icon="i-ph-bell-bold"
      class="relative"
      color="neutral"
      variant="ghost"
      size="sm"
      :aria-label="
        unreadCount > 0
          ? t({
              key: 'unread_notifications',
              ns: 'a11y',
              params: { count: unreadCount > 9 ? '9+' : String(unreadCount) }
            })
          : t('navbar_notifications')
      "
    >
      <template v-if="unreadCount > 0" #trailing>
        <UBadge
          color="error"
          size="xs"
          :ui="{ base: 'rounded-full' }"
          class="absolute -right-1 -top-1"
        >
          {{ unreadCount > 9 ? '9+' : unreadCount }}
        </UBadge>
      </template>
    </UButton>

    <template #content>
      <div class="flex flex-col w-80 sm:w-96 max-h-[32rem]">
        <div
          class="p-4 border-b border-default flex items-center justify-between bg-default sticky top-0 z-10 rounded-t-lg"
        >
          <h2 class="text-base font-semibold text-highlighted">
            {{ t('navbar_notifications') }}
          </h2>
          <UButton
            v-if="unreadCount > 0"
            :loading="notificationStore.markingAll"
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
              icon="i-ph-warning-circle-bold"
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
                  icon="i-ph-arrows-clockwise-bold"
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
            <UIcon name="i-ph-circle-notch-bold" class="w-6 h-6 animate-spin text-dimmed" />
          </div>

          <div v-else-if="notifications.length === 0 && !error" class="p-12 text-center">
            <UIcon name="i-ph-bell-slash-bold" class="w-12 h-12 text-dimmed mx-auto mb-3" />
            <p class="text-sm text-muted font-medium">
              {{ tr('notifications_dropdown_empty', 'No notifications yet') }}
            </p>
          </div>

          <div v-else class="divide-y divide-default">
            <div
              v-for="notification in notifications"
              :key="notification.id"
              v-press
              class="relative p-4 transition-colors cursor-pointer hover:bg-muted flex gap-3 items-start"
              :class="{ 'bg-primary/10': !notification.read }"
              @click="
                () => {
                  void handleNotificationClick(notification)
                }
              "
            >
              <div
                class="mt-1 flex items-center justify-center w-8 h-8 rounded-full shrink-0"
                :class="notification.read ? 'bg-elevated text-muted' : 'bg-primary/10 text-primary'"
              >
                <UIcon :name="notification.icon || 'i-ph-bell-bold'" class="w-4 h-4" />
              </div>

              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-sm font-semibold text-highlighted truncate">
                    <span v-if="!notification.read" class="sr-only"
                      >{{ $t({ key: 'unread', ns: 'a11y' }) }}:
                    </span>
                    {{ notificationText(notification.title) }}
                  </p>
                  <span class="text-2xs text-muted shrink-0">
                    {{ formatDate(notification.createdAt, 'MMM d, p') }}
                  </span>
                </div>
                <p class="mt-1 text-xs text-toned line-clamp-2 leading-relaxed">
                  {{ notificationText(notification.message) }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div class="p-3 border-t border-default bg-muted text-center rounded-b-lg">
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
