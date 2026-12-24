<template>
  <UCard
    :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow', body: 'p-4 sm:p-5' }"
    class="overflow-hidden"
  >
    <div class="flex items-center justify-between gap-4">
      <div class="max-w-2xl">
        <p class="text-xs font-medium text-muted">{{ t('recovery_context_timeline_label') }}</p>
        <h3 class="mt-0.5 text-base font-semibold text-highlighted">
          {{ t('recovery_context_timeline_title') }}
        </h3>
        <p class="mt-1 text-sm leading-relaxed text-toned">
          {{ t('recovery_context_timeline_description') }}
        </p>
      </div>
      <UButton
        v-if="showViewAll"
        to="/recovery"
        color="neutral"
        variant="ghost"
        size="xs"
        trailing-icon="i-lucide-arrow-right"
      >
        {{ t('recovery_context_view_history') }}
      </UButton>
    </div>

    <div
      v-if="groupedItems.length === 0"
      class="mt-4 border-t border-default pt-4 text-sm text-toned"
    >
      <div class="flex items-start gap-3">
        <UIcon name="i-lucide-archive" class="mt-0.5 size-5 shrink-0 text-muted" />
        <div>
          <p class="font-medium text-highlighted">
            {{ t('recovery_context_timeline_empty_title') }}
          </p>
          <p class="mt-1 leading-relaxed">
            {{ t('recovery_context_timeline_empty_description') }}
          </p>
        </div>
      </div>
    </div>

    <div v-else class="mt-6 space-y-6">
      <div v-for="group in groupedItems" :key="group.dateKey">
        <div class="mb-3 flex items-center justify-between gap-2">
          <div class="flex items-center gap-3">
            <div class="flex size-8 items-center justify-center rounded-full bg-elevated">
              <UIcon name="i-lucide-calendar-days" class="size-4 text-muted" />
            </div>
            <div>
              <p class="text-sm font-semibold text-highlighted">
                {{
                  formatLocalizedDate(group.dateKey, {
                    weekday: 'long',
                    month: 'short',
                    day: 'numeric',
                    timeZone: 'UTC'
                  })
                }}
              </p>
              <p class="text-xs text-muted">
                {{ t('recovery_context_item_count', { count: group.items.length }) }}
              </p>
            </div>
          </div>
          <UButton
            v-if="group.items.length > 3"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="
              () => {
                void toggleGroup(group.dateKey)
              }
            "
          >
            {{
              expandedGroups.has(group.dateKey)
                ? t('recovery_context_show_less')
                : t('recovery_context_show_all')
            }}
          </UButton>
        </div>

        <div class="relative space-y-2 pl-4">
          <div class="absolute bottom-0 left-3 top-0 w-px bg-default" />
          <button
            v-for="item in visibleItems(group)"
            :key="item.id"
            type="button"
            class="relative flex w-full items-start justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-elevated"
            @click="
              () => {
                void $emit('select', item)
              }
            "
          >
            <div
              class="absolute left-0 top-5 h-2.5 w-2.5 -translate-x-[21px] rounded-full border-2 border-(--ui-bg)"
              :style="{ backgroundColor: item.color }"
            />
            <div class="flex min-w-0 items-start gap-3">
              <div
                class="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl"
                :style="{ backgroundColor: item.color }"
              >
                <UIcon :name="item.icon" class="size-4 text-highlighted" />
              </div>

              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="text-sm font-semibold text-highlighted">
                    {{ item.label }}
                  </p>
                  <UBadge :color="badgeColor(item.sourceType)" variant="subtle" size="sm">
                    {{ sourceLabel(item.sourceType) }}
                  </UBadge>
                </div>
                <p class="mt-1 text-sm leading-relaxed text-toned">
                  {{ item.description || item.origin }}
                </p>
              </div>
            </div>

            <div class="shrink-0 text-right">
              <p class="text-xs font-medium text-muted">
                {{
                  item.isRange
                    ? formatLocalizedDate(item.endAt, {
                        month: 'short',
                        day: 'numeric',
                        timeZone: 'UTC'
                      })
                    : formatTime(item.startAt)
                }}
              </p>
              <p v-if="item.severity" class="mt-1 text-xs text-muted">
                {{ t('recovery_context_severity', { value: item.severity }) }}
              </p>
            </div>
          </button>
        </div>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import type { RecoveryContextItem, RecoveryContextSourceType } from '~/types/recovery-context'

  const props = withDefaults(
    defineProps<{
      items: RecoveryContextItem[]
      showViewAll?: boolean
    }>(),
    {
      showViewAll: true
    }
  )

  defineEmits<{
    select: [item: RecoveryContextItem]
  }>()

  const { t } = useTranslate('dashboard')
  const { formatTime } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const expandedGroups = ref(new Set<string>())

  const groupedItems = computed(() => {
    const groups = new Map<string, RecoveryContextItem[]>()

    for (const item of props.items) {
      const dateKey = item.startAt.slice(0, 10)
      const current = groups.get(dateKey) || []
      current.push(item)
      groups.set(dateKey, current)
    }

    return [...groups.entries()].map(([dateKey, items]) => ({
      dateKey,
      items
    }))
  })

  function visibleItems(group: { dateKey: string; items: RecoveryContextItem[] }) {
    if (expandedGroups.value.has(group.dateKey) || group.items.length <= 3) {
      return group.items
    }
    return group.items.slice(0, 3)
  }

  function toggleGroup(dateKey: string) {
    const next = new Set(expandedGroups.value)
    if (next.has(dateKey)) next.delete(dateKey)
    else next.add(dateKey)
    expandedGroups.value = next
  }

  function sourceLabel(sourceType: RecoveryContextSourceType) {
    if (sourceType === 'imported') return t.value('recovery_context_source_imported')
    if (sourceType === 'manual_event') return t.value('recovery_context_source_manual_event')
    return t.value('recovery_context_source_checkin')
  }

  function badgeColor(sourceType: RecoveryContextSourceType) {
    if (sourceType === 'imported') return 'info'
    if (sourceType === 'manual_event') return 'warning'
    return 'success'
  }
</script>
