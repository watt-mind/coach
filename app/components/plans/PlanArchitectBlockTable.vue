<template>
  <div class="overflow-hidden rounded-none border border-default bg-muted sm:rounded-xl">
    <div class="overflow-x-auto">
      <table class="w-full min-w-[860px] table-fixed text-xs text-left">
        <thead class="bg-muted">
          <tr class="text-left text-xs font-medium text-muted">
            <th class="px-3 py-2.5 w-[28%]">{{ t('architect_block') }}</th>
            <th class="px-3 py-2.5 w-[10%]">{{ t('architect_span') }}</th>
            <th class="px-3 py-2.5 w-[7%]">{{ t('architect_weeks_abbr') }}</th>
            <th class="px-3 py-2.5 w-[12%] text-primary">{{ t('architect_target_min') }}</th>
            <th class="px-3 py-2.5 w-[12%]">{{ t('architect_scheduled_min') }}</th>
            <th class="px-3 py-2.5 w-[10%] text-primary">{{ t('architect_target_tss') }}</th>
            <th class="px-3 py-2.5 w-[12%]">{{ t('architect_scheduled_tss') }}</th>
            <th class="px-3 py-2.5 w-[9%] text-right pr-4">{{ t('architect_sessions') }}</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="block in blockAnalytics" :key="`analytics-${block.blockId}`">
            <!-- Block row -->
            <tr
              data-mouse-shortcut
              class="group/row cursor-pointer border-t border-default transition-colors hover:bg-muted"
              :class="{ 'bg-primary/5': expandedIds.includes(block.blockId) }"
              @click="
                () => {
                  void $emit('toggle-expanded', block.blockId)
                }
              "
            >
              <td class="px-3 py-2.5">
                <div class="flex items-center gap-3 min-w-0">
                  <UIcon
                    :name="
                      expandedIds.includes(block.blockId)
                        ? 'i-ph-caret-down-bold'
                        : 'i-ph-caret-right-bold'
                    "
                    class="h-3.5 w-3.5 shrink-0 text-muted"
                  />
                  <UBadge
                    v-press
                    size="sm"
                    variant="soft"
                    :color="blockChrome(block.blockType).badgeColor"
                    class="cursor-pointer"
                    @click.stop="$emit('edit-block', block.blockId)"
                  >
                    {{ block.blockType ? blockTypeLabel(block.blockType) : t('architect_block') }}
                  </UBadge>
                  <div class="min-w-0 flex items-center gap-2">
                    <button
                      type="button"
                      class="truncate text-left text-xs font-semibold text-highlighted"
                      :aria-expanded="expandedIds.includes(block.blockId)"
                    >
                      {{ block.blockName }}
                    </button>
                    <UButton
                      :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      icon="i-ph-note-pencil-bold"
                      class="opacity-0 group-hover/row:opacity-100 transition-opacity p-0 h-4 w-4"
                      @click.stop="$emit('edit-block', block.blockId)"
                    />
                  </div>
                </div>
              </td>
              <td class="px-3 py-2.5 text-2xs text-muted whitespace-nowrap">
                {{
                  t('architect_week_span', {
                    start: block.startWeekNumber,
                    end: block.endWeekNumber
                  })
                }}
              </td>
              <td class="px-3 py-2.5 text-xs text-highlighted whitespace-nowrap">
                {{ block.weekCount }}
              </td>
              <td class="px-3 py-2.5 text-xs text-highlighted whitespace-nowrap">
                {{ formatMinutes(block.targetMinutes) }}
              </td>
              <td class="px-3 py-2.5 text-xs text-highlighted whitespace-nowrap">
                {{ formatMinutes(block.scheduledMinutes) }}
              </td>
              <td class="px-3 py-2.5 text-xs text-highlighted whitespace-nowrap">
                {{ block.targetTss }}
              </td>
              <td class="px-3 py-2.5 text-xs text-highlighted whitespace-nowrap">
                {{ block.scheduledTss }}
              </td>
              <td class="px-3 py-2.5 text-xs text-highlighted whitespace-nowrap text-right pr-4">
                {{ block.workoutCount }}
              </td>
            </tr>

            <!-- Weeks sub-table -->
            <tr v-if="expandedIds.includes(block.blockId)" class="bg-muted">
              <td colspan="8" class="p-0 border-t border-default">
                <div class="overflow-x-auto">
                  <table class="w-full text-2xs">
                    <thead class="bg-muted">
                      <tr class="text-left text-2xs font-medium text-muted">
                        <th class="px-8 py-1.5 w-[28%]">{{ t('architect_week') }}</th>
                        <th class="px-3 py-1.5 w-[20%]">{{ t('dashboard_focus') }}</th>
                        <th class="px-3 py-1.5 text-primary w-[12%]">
                          {{ t('architect_target_min') }}
                        </th>
                        <th class="px-3 py-1.5 w-[12%]">{{ t('architect_scheduled_min') }}</th>
                        <th class="px-3 py-1.5 text-primary w-[10%]">
                          {{ t('architect_target_tss') }}
                        </th>
                        <th class="px-3 py-1.5 w-[12%]">{{ t('architect_scheduled_tss') }}</th>
                        <th class="px-3 py-1.5 text-right pr-4">{{ t('architect_sessions') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <template
                        v-for="week in getWeeksInBlock(block.blockId)"
                        :key="`nested-week-${week.weekId}`"
                      >
                        <!-- Week row -->
                        <tr
                          data-mouse-shortcut
                          class="border-t border-default last:border-b-0 cursor-pointer transition-colors"
                          :class="
                            expandedWeekIds.includes(week.weekId)
                              ? 'bg-primary/10'
                              : selectedWeekId === week.weekId
                                ? 'bg-primary/5'
                                : 'hover:bg-primary/5'
                          "
                          @click.stop="toggleWeekExpanded(week.weekId)"
                        >
                          <td class="px-8 py-2 font-medium text-highlighted">
                            <div class="flex items-center gap-2">
                              <UIcon
                                :name="
                                  expandedWeekIds.includes(week.weekId)
                                    ? 'i-ph-caret-down-bold'
                                    : 'i-ph-caret-right-bold'
                                "
                                class="h-3 w-3 shrink-0 text-muted"
                              />
                              <button
                                type="button"
                                class="text-left"
                                :aria-expanded="expandedWeekIds.includes(week.weekId)"
                              >
                                {{ t('dashboard_week_number', { number: week.weekNumber }) }}
                              </button>
                            </div>
                          </td>
                          <td class="px-3 py-2 text-muted truncate max-w-[12rem]">
                            {{ week.weekFocus }}
                          </td>
                          <td class="px-3 py-2 text-highlighted">
                            <UInput
                              v-model.number="week.targetMinutes"
                              :aria-label="`${t('architect_week')} ${week.weekNumber}: ${t('architect_target_minutes')}`"
                              type="number"
                              size="xs"
                              variant="none"
                              class="w-16 font-semibold -ml-2"
                              @update:model-value="
                                (val) =>
                                  $emit(
                                    'update-week-target',
                                    week.weekId,
                                    'volumeTargetMinutes',
                                    val
                                  )
                              "
                              @click.stop
                            />
                          </td>
                          <td class="px-3 py-2 text-highlighted">
                            {{ formatMinutes(week.scheduledMinutes) }}
                          </td>
                          <td class="px-3 py-2 text-highlighted">
                            <UInput
                              v-model.number="week.targetTss"
                              :aria-label="`${t('architect_week')} ${week.weekNumber}: ${t('architect_target_tss')}`"
                              type="number"
                              size="xs"
                              variant="none"
                              class="w-16 font-semibold -ml-2"
                              @update:model-value="
                                (val) => $emit('update-week-target', week.weekId, 'tssTarget', val)
                              "
                              @click.stop
                            />
                          </td>
                          <td class="px-3 py-2 text-highlighted">{{ week.scheduledTss }}</td>
                          <td class="px-3 py-2 text-right font-semibold text-primary pr-4">
                            {{ week.workoutCount }}
                          </td>
                        </tr>

                        <!-- Day sub-rows -->
                        <tr
                          v-if="expandedWeekIds.includes(week.weekId)"
                          class="border-t border-default"
                        >
                          <td colspan="7" class="p-0">
                            <table class="w-full text-2xs bg-muted">
                              <thead>
                                <tr class="text-left text-2xs font-medium text-muted">
                                  <th class="px-12 py-1.5 w-[15%]">{{ t('dashboard_day') }}</th>
                                  <th class="px-3 py-1.5">{{ t('wizard_workouts') }}</th>
                                  <th class="px-3 py-1.5 w-[12%]">{{ t('wizard_duration') }}</th>
                                  <th class="px-3 py-1.5 w-[10%]">TSS</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr
                                  v-for="dayIdx in 7"
                                  :key="dayIdx"
                                  class="group/day border-t border-default transition-colors"
                                  :class="[
                                    dragOverKey === `${week.weekId}:${dayIdx - 1}`
                                      ? 'bg-primary/20 ring-1 ring-primary/40 ring-inset'
                                      : getWorkoutsByDay(week.weekId, dayIdx - 1).length
                                        ? ''
                                        : 'text-muted'
                                  ]"
                                  @dragover.prevent="dragOverKey = `${week.weekId}:${dayIdx - 1}`"
                                  @dragleave="dragOverKey = null"
                                  @drop.prevent="onDayDrop(week.weekId, dayIdx - 1, $event)"
                                >
                                  <td
                                    class="px-12 py-1.5 font-semibold whitespace-nowrap"
                                    :class="
                                      getWorkoutsByDay(week.weekId, dayIdx - 1).length
                                        ? 'text-highlighted'
                                        : 'text-muted'
                                    "
                                  >
                                    {{ DAY_LABELS[dayIdx - 1] }}
                                  </td>
                                  <td class="px-3 py-1.5">
                                    <div class="flex items-center justify-between gap-2">
                                      <div
                                        v-if="getWorkoutsByDay(week.weekId, dayIdx - 1).length"
                                        class="flex flex-wrap gap-1"
                                      >
                                        <span
                                          v-for="workout in getWorkoutsByDay(
                                            week.weekId,
                                            dayIdx - 1
                                          )"
                                          :key="workout.id"
                                          v-press
                                          draggable="true"
                                          class="inline-flex cursor-grab active:cursor-grabbing items-center gap-1 rounded-md bg-primary/10 border border-primary/20 px-1.5 py-0.5 text-2xs font-semibold text-highlighted select-none"
                                          @dragstart="
                                            onWorkoutDragStart($event, week.weekId, workout)
                                          "
                                          @click="$emit('move-workout', week.weekId, workout)"
                                        >
                                          <UiSportIcon
                                            :type="workout.type || workout.category"
                                            size="xs"
                                          />
                                          {{ workout.title || t('dashboard_workout') }}
                                          <span class="sr-only">{{ t('architect_move_to') }}</span>
                                        </span>
                                      </div>
                                      <span v-else class="text-muted">{{
                                        t('architect_rest')
                                      }}</span>

                                      <UDropdownMenu
                                        :items="getAddMenuItems(week.weekId, dayIdx - 1)"
                                        :content="{ align: 'end', side: 'right' }"
                                      >
                                        <UButton
                                          :aria-label="$t({ key: 'a11y_add', ns: 'common' })"
                                          size="xs"
                                          color="neutral"
                                          variant="ghost"
                                          icon="i-ph-plus-circle-bold"
                                          class="h-5 w-5 p-0 opacity-0 transition-opacity group-hover/day:opacity-100"
                                        />
                                      </UDropdownMenu>
                                    </div>
                                  </td>
                                  <td class="px-3 py-1.5 text-muted whitespace-nowrap">
                                    <template
                                      v-if="getWorkoutsByDay(week.weekId, dayIdx - 1).length"
                                    >
                                      {{
                                        formatMinutes(
                                          getWorkoutsByDay(week.weekId, dayIdx - 1).reduce(
                                            (s: number, w: any) =>
                                              s + Math.round((w.durationSec || 0) / 60),
                                            0
                                          )
                                        )
                                      }}
                                    </template>
                                    <span v-else>—</span>
                                  </td>
                                  <td class="px-3 py-1.5 text-muted whitespace-nowrap">
                                    <template
                                      v-if="getWorkoutsByDay(week.weekId, dayIdx - 1).length"
                                    >
                                      {{
                                        getWorkoutsByDay(week.weekId, dayIdx - 1).reduce(
                                          (s: number, w: any) => s + Math.round(w.tss || 0),
                                          0
                                        ) || '—'
                                      }}
                                    </template>
                                    <span v-else>—</span>
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      </template>

                      <!-- Quick Add Week Row -->
                      <tr class="border-t border-default bg-muted">
                        <td colspan="7" class="px-8 py-2">
                          <UButton
                            size="xs"
                            color="primary"
                            variant="ghost"
                            icon="i-ph-plus-circle-bold"
                            :label="t('architect_add_week')"
                            @click.stop="$emit('add-week', block.blockId)"
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </td>
            </tr>
          </template>

          <!-- Quick Add Block Row -->
          <tr class="border-t border-default">
            <td colspan="8" class="px-3 py-3">
              <UButton
                color="neutral"
                variant="outline"
                icon="i-ph-plus-bold"
                :label="t('architect_add_block')"
                block
                @click="
                  () => {
                    void $emit('add-block')
                  }
                "
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('plans')
  const { formatLocalizedDate } = useLocalizedDate()

  // Monday first; 2024-01-01 was a Monday
  const DAY_LABELS = computed(() =>
    Array.from({ length: 7 }, (_, index) =>
      formatLocalizedDate(new Date(Date.UTC(2024, 0, 1 + index)), {
        weekday: 'short',
        timeZone: 'UTC'
      })
    )
  )

  const props = defineProps<{
    blockAnalytics: any[]
    weekAnalytics: any[]
    expandedIds: string[]
    selectedWeekId: string | null
    sortedBlocks: any[]
  }>()

  const emit = defineEmits<{
    'toggle-expanded': [id: string]
    'edit-block': [id: string]
    'select-week': [id: string]
    'add-week': [id: string]
    'add-block': []
    'add-day-item': [weekId: string, dayIndex: number, kind: 'workout' | 'note']
    'update-week-target': [weekId: string, field: string, value: number]
    'table-workout-drop': [payload: { toWeekId: string; toDayIndex: number; data: string }]
    'move-workout': [weekId: string, workout: any]
  }>()

  // Local state for week-level expansion
  const expandedWeekIds = ref<string[]>([])
  const dragOverKey = ref<string | null>(null)

  function toggleWeekExpanded(weekId: string) {
    expandedWeekIds.value = expandedWeekIds.value.includes(weekId)
      ? expandedWeekIds.value.filter((id) => id !== weekId)
      : [...expandedWeekIds.value, weekId]

    emit('select-week', weekId)
  }

  function onWorkoutDragStart(event: DragEvent, weekId: string, workout: any) {
    event.dataTransfer!.effectAllowed = 'move'
    event.dataTransfer!.setData(
      'application/json',
      JSON.stringify({ moveWorkout: true, fromWeekId: weekId, workoutId: workout.id })
    )
  }

  function onDayDrop(toWeekId: string, toDayIndex: number, event: DragEvent) {
    dragOverKey.value = null
    const data = event.dataTransfer?.getData('application/json')
    if (!data) return
    emit('table-workout-drop', { toWeekId, toDayIndex, data })
  }

  function getWeeksInBlock(blockId: string) {
    return props.weekAnalytics.filter((w) => w.blockId === blockId)
  }

  function getAddMenuItems(weekId: string, dayIndex: number) {
    return [
      [
        {
          label: t.value('architect_new_workout'),
          icon: 'i-ph-person-simple-bike-bold',
          onSelect: () => emit('add-day-item', weekId, dayIndex, 'workout')
        },
        {
          label: t.value('architect_new_note'),
          icon: 'i-ph-file-text-bold',
          onSelect: () => emit('add-day-item', weekId, dayIndex, 'note')
        }
      ]
    ]
  }

  function getWorkoutsByDay(weekId: string, dayIndex: number): any[] {
    for (const block of props.sortedBlocks) {
      const week = (block.weeks || []).find((w: any) => w.id === weekId)
      if (week) {
        return (week.workouts || []).filter((wo: any) => wo.dayIndex === dayIndex)
      }
    }
    return []
  }

  function blockTypeLabel(type: string) {
    return ['PREP', 'BASE', 'BUILD', 'PEAK', 'RACE', 'TRANSITION'].includes(type)
      ? t.value(`wizard_block_type_${type.toLowerCase()}`)
      : type
  }

  function blockChrome(type: string) {
    const t = String(type || '').toUpperCase()
    if (t.includes('BUILD')) return { badgeColor: 'success' as const }
    if (t.includes('PEAK')) return { badgeColor: 'info' as const }
    if (t.includes('RECOVERY') || t.includes('DELOAD') || t.includes('TAPER'))
      return { badgeColor: 'warning' as const }
    return { badgeColor: 'neutral' as const }
  }

  function formatMinutes(minutes: number) {
    const safeMinutes = Math.max(0, Math.round(minutes || 0))
    const hours = Math.floor(safeMinutes / 60)
    const remainder = safeMinutes % 60
    if (!hours) return `${remainder}m`
    if (!remainder) return `${hours}h`
    return `${hours}h ${remainder}m`
  }
</script>
