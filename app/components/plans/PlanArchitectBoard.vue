<template>
  <div class="space-y-6">
    <article
      v-for="block in sortedBlocks"
      :key="block.id"
      class="overflow-hidden rounded-none border bg-default transition-colors sm:rounded-xl"
      :class="blockChrome(block).card"
    >
      <div class="border-b px-4 py-5 sm:p-6" :class="blockChrome(block).header">
        <div class="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div class="space-y-3">
            <div class="flex flex-wrap items-center gap-2">
              <UBadge size="sm" variant="solid" :color="blockChrome(block).badgeColor">
                {{ blockTypeLabel(block.type || 'BLOCK') }}
              </UBadge>
              <span class="text-xs font-medium text-muted">
                {{ t('architect_season_phase', { number: block.order }) }}
              </span>
            </div>

            <div>
              <h3 class="text-base font-semibold text-highlighted">
                {{ block.name }}
              </h3>
              <p class="mt-1 text-sm text-muted">
                {{ getBlockSummary(block) }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              :icon="isCollapsed(block.id) ? 'i-ph-caret-down-bold' : 'i-ph-caret-up-bold'"
              @click="
                () => {
                  void $emit('toggle-collapsed', block.id)
                }
              "
            >
              <span class="sm:hidden">{{
                isCollapsed(block.id) ? t('architect_open') : t('page_close')
              }}</span>
              <span class="hidden sm:inline">{{
                isCollapsed(block.id) ? t('architect_expand') : t('architect_collapse')
              }}</span>
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-note-pencil-bold"
              @click="
                () => {
                  void $emit('edit-block', block)
                }
              "
            >
              <span class="sm:hidden">{{ t('architect_edit') }}</span>
              <span class="hidden sm:inline">{{ t('architect_edit') }}</span>
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-trash-bold"
              @click="
                () => {
                  void $emit('remove-block', block.id)
                }
              "
            >
              <span class="sm:hidden">{{ t('index_delete') }}</span>
              <span class="hidden sm:inline">{{ t('architect_remove') }}</span>
            </UButton>
          </div>
        </div>
      </div>

      <div v-if="!isCollapsed(block.id)" class="p-0 sm:p-6">
        <div class="lg:hidden divide-y divide-default">
          <article
            v-for="week in orderedWeeks(block)"
            :id="`architect-week-${week.id}`"
            :key="`${block.id}-${week.id}-mobile`"
            class="relative overflow-hidden border-y border-default py-3 first:pt-0 last:pb-0"
            :class="getWeekRowSurface(week)"
          >
            <div
              v-if="activeWeekId === week.id"
              class="pointer-events-none absolute inset-0 ring-2 ring-primary ring-inset"
            />

            <div
              data-mouse-shortcut
              class="border-b border-default px-4 py-4"
              @click="
                () => {
                  void $emit('select-week', week.id)
                }
              "
            >
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <div class="text-xs font-medium text-muted">
                    {{ t('dashboard_week_number', { number: week.weekNumber }) }}
                  </div>
                  <button
                    type="button"
                    class="block w-full text-left mt-2 text-lg font-semibold leading-tight text-highlighted"
                    :aria-pressed="activeWeekId === week.id"
                  >
                    {{ week.focus || t('architect_untitled_week') }}
                  </button>
                </div>

                <div class="flex shrink-0 gap-1">
                  <UButton
                    :aria-label="$t({ key: 'a11y_duplicate', ns: 'common' })"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-copy-bold"
                    @click.stop="$emit('duplicate-week', block.id, week.id)"
                  />
                  <UButton
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-note-pencil-bold"
                    @click.stop="$emit('edit-week', block.id, week)"
                  />
                </div>
              </div>

              <div class="mt-4 grid grid-cols-2 gap-2">
                <div class="">
                  <div class="text-xs font-medium text-muted">
                    {{ t('architect_minutes') }}
                  </div>
                  <div class="mt-1 text-sm font-semibold text-highlighted">
                    {{ formatMinutes(getWeekSummary(week).scheduledMinutes) }}
                  </div>
                </div>
                <div class="">
                  <div class="text-xs font-medium text-muted">TSS</div>
                  <div class="mt-1 text-sm font-semibold text-highlighted">
                    {{ getWeekSummary(week).scheduledTss }}
                  </div>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-3">
              <div
                v-for="dayIndex in 7"
                :key="`${week.id}-${dayIndex - 1}-mobile`"
                class="group/day rounded-xl border border-default bg-default p-3"
                :class="
                  dragOverKey === `${week.id}:${dayIndex - 1}`
                    ? 'ring-2 ring-primary ring-inset'
                    : ''
                "
                @dragover.prevent="$emit('dragover', week.id, dayIndex - 1)"
                @dragleave="$emit('dragleave', week.id, dayIndex - 1, $event)"
                @drop.prevent="$emit('drop', week.id, dayIndex - 1, $event)"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-medium text-muted">
                    {{ dayLabels[dayIndex - 1] }}
                  </span>
                  <UBadge
                    v-if="getWorkouts(week, dayIndex - 1).length"
                    size="xs"
                    variant="soft"
                    color="primary"
                    class="font-semibold"
                  >
                    {{ getWorkouts(week, dayIndex - 1).length }}
                  </UBadge>
                </div>

                <div class="mt-3 space-y-2">
                  <PlanArchitectWorkoutCard
                    v-for="workout in getWorkouts(week, dayIndex - 1)"
                    :key="workout.id"
                    :workout="workout"
                    :in-library="isWorkoutInLibrary(workout)"
                    @edit="$emit('edit-workout', week.id, dayIndex - 1, workout)"
                    @remove="(id) => $emit('remove-workout', week.id, id)"
                    @copy-to-library="(w) => $emit('copy-to-library', w)"
                  />
                  <div
                    v-if="!getWorkouts(week, dayIndex - 1).length"
                    class="text-center text-2xs text-muted"
                  >
                    {{ t('architect_empty') }}
                  </div>
                </div>

                <UDropdownMenu
                  :items="getAddMenuItems(week.id, dayIndex - 1)"
                  :content="{ align: 'end', side: 'bottom' }"
                >
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-ph-plus-circle-bold"
                    class="mt-3 w-full justify-center"
                  >
                    {{ t('architect_add') }}
                  </UButton>
                </UDropdownMenu>
              </div>
            </div>
          </article>
        </div>

        <div class="hidden overflow-x-auto lg:block">
          <div
            class="min-w-[1000px] overflow-hidden lg:grid"
            style="grid-template-columns: 136px repeat(7, minmax(0, 1fr)) 120px"
          >
            <div
              class="border-b border-r border-default bg-muted p-3 text-xs font-medium text-muted"
            >
              {{ t('architect_week') }}
            </div>
            <div
              v-for="(dayName, dayIdx) in days"
              :key="`${block.id}-${dayName}`"
              class="border-b border-r border-default bg-muted p-3 text-center text-xs font-medium text-muted last:border-r-0"
            >
              {{ dayLabels[dayIdx] }}
            </div>
            <div class="border-b border-default bg-muted p-3 text-xs font-medium text-muted">
              {{ t('architect_summary') }}
            </div>

            <template v-for="week in orderedWeeks(block)" :key="week.id">
              <!-- Week Rail -->
              <div
                :id="`architect-week-${week.id}`"
                data-mouse-shortcut
                class="group/rail relative flex min-h-[188px] flex-col justify-between border-r border-default p-3 cursor-pointer"
                :class="getWeekRowSurface(week)"
                @click="
                  () => {
                    void $emit('select-week', week.id)
                  }
                "
              >
                <div
                  v-if="activeWeekId === week.id"
                  class="pointer-events-none absolute inset-0 ring-2 ring-primary ring-inset"
                />
                <div class="space-y-3">
                  <div class="text-xs font-medium text-muted">
                    {{ t('dashboard_week_number', { number: week.weekNumber }) }}
                  </div>
                  <button
                    type="button"
                    class="block w-full text-left break-words text-sm font-semibold leading-snug text-highlighted"
                    :aria-pressed="activeWeekId === week.id"
                  >
                    {{ week.focus || t('architect_untitled_week') }}
                  </button>
                  <!-- Zone Distributions -->
                  <div class="mt-4 space-y-4">
                    <div v-for="type in ['power', 'hr'] as const" :key="type">
                      <div v-if="getZoneBars(week, type).some((b) => b.duration > 0)">
                        <div class="text-xs font-semibold text-muted">
                          {{
                            type === 'power'
                              ? t('architect_power_distribution')
                              : t('architect_hr_distribution')
                          }}
                        </div>
                        <div
                          class="mt-1.5 flex h-8 items-end gap-1"
                          role="img"
                          :aria-label="
                            getZoneBars(week, type)
                              .map(
                                (bar) =>
                                  `Z${bar.zoneIndex}: ${formatMinutes(Math.round(bar.duration / 60))}`
                              )
                              .join(', ')
                          "
                        >
                          <UTooltip
                            v-for="bar in getZoneBars(week, type)"
                            :key="`${type}-${week.id}-${bar.zoneIndex}`"
                            :text="`Z${bar.zoneIndex}: ${formatMinutes(Math.round(bar.duration / 60))}`"
                            class="h-full flex-1 flex items-end"
                          >
                            <div
                              class="w-full rounded-t-[2px]"
                              :style="{ height: `${bar.height}%`, backgroundColor: bar.color }"
                            />
                          </UTooltip>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div
                  class="flex flex-wrap gap-2 opacity-100 lg:opacity-0 lg:group-hover/rail:opacity-100 transition-opacity"
                >
                  <UButton
                    :aria-label="$t({ key: 'a11y_duplicate', ns: 'common' })"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-copy-bold"
                    @click.stop="$emit('duplicate-week', block.id, week.id)"
                  />
                  <UButton
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-note-pencil-bold"
                    @click.stop="$emit('edit-week', block.id, week)"
                  />
                </div>
              </div>

              <!-- Day Cells -->
              <div
                v-for="dayIndex in 7"
                :key="`${week.id}-${dayIndex - 1}`"
                class="group/day flex min-h-[188px] min-w-0 flex-col border-r border-default p-1.5 last:border-r-0"
                :class="[
                  getWeekRowSurface(week),
                  dragOverKey === `${week.id}:${dayIndex - 1}`
                    ? 'ring-2 ring-primary ring-inset'
                    : ''
                ]"
                @dragover.prevent="$emit('dragover', week.id, dayIndex - 1)"
                @dragleave="$emit('dragleave', week.id, dayIndex - 1, $event)"
                @drop.prevent="$emit('drop', week.id, dayIndex - 1, $event)"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-medium text-muted">{{ dayLabels[dayIndex - 1] }}</span>
                  <UBadge
                    v-if="getWorkouts(week, dayIndex - 1).length"
                    size="xs"
                    variant="soft"
                    color="primary"
                    class="font-semibold"
                  >
                    {{ getWorkouts(week, dayIndex - 1).length }}
                  </UBadge>
                </div>
                <div class="mt-3 flex-1 space-y-2">
                  <PlanArchitectWorkoutCard
                    v-for="workout in getWorkouts(week, dayIndex - 1)"
                    :key="workout.id"
                    :workout="workout"
                    :in-library="isWorkoutInLibrary(workout)"
                    @edit="$emit('edit-workout', week.id, dayIndex - 1, workout)"
                    @remove="(id) => $emit('remove-workout', week.id, id)"
                    @copy-to-library="(w) => $emit('copy-to-library', w)"
                  />
                  <div
                    v-if="!getWorkouts(week, dayIndex - 1).length"
                    class="text-2xs text-muted text-center"
                  >
                    {{ t('architect_empty') }}
                  </div>
                </div>
                <UDropdownMenu
                  :items="getAddMenuItems(week.id, dayIndex - 1)"
                  :content="{ align: 'start', side: 'top' }"
                >
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-ph-plus-circle-bold"
                    class="mt-2 justify-center opacity-0 transition-opacity focus-visible:opacity-100 lg:group-hover/day:opacity-100"
                  >
                    {{ t('architect_add') }}
                  </UButton>
                </UDropdownMenu>
              </div>

              <!-- Week Summary -->
              <div
                class="min-h-[188px] border-l border-default p-3"
                :class="getWeekRowSurface(week)"
              >
                <div class="text-xs font-medium text-muted">
                  {{ t('architect_summary') }}
                </div>
                <div class="mt-3 divide-y divide-default">
                  <div
                    v-for="metric in ['minutes', 'tss'] as const"
                    :key="metric"
                    class="py-3 first:pt-0 last:pb-0"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <div class="text-xs font-medium text-muted">
                        {{ metric === 'minutes' ? t('architect_minutes') : 'TSS' }}
                      </div>
                      <div class="text-2xs font-semibold text-highlighted">
                        {{
                          metric === 'minutes'
                            ? formatMinutes(getWeekSummary(week).scheduledMinutes)
                            : getWeekSummary(week).scheduledTss
                        }}
                      </div>
                    </div>
                    <UProgress
                      :aria-label="`${t('dashboard_week_number', { number: week.weekNumber })}: ${metric === 'minutes' ? t('architect_minutes') : 'TSS'}`"
                      class="mt-1.5"
                      size="xs"
                      :color="metric === 'minutes' ? 'primary' : 'neutral'"
                      :model-value="getCompletion(week, metric)"
                    />
                  </div>
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </article>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useLocalizedDate } from '~/composables/useLocalizedDate'
  import PlanArchitectWorkoutCard from './PlanArchitectWorkoutCard.vue'
  import { calculateWeekZoneDistribution } from '~/utils/workout-analytics'
  import { ZONE_COLORS } from '~/utils/zone-colors'

  const { t } = useTranslate('plans')
  const { formatLocalizedDate } = useLocalizedDate()
  // `days` starts on Monday; 1 January 2024 was one.
  const dayLabels = computed(() =>
    props.days.map((_, index) =>
      formatLocalizedDate(new Date(Date.UTC(2024, 0, 1 + index)), {
        weekday: 'short',
        timeZone: 'UTC'
      })
    )
  )

  const props = defineProps<{
    sortedBlocks: any[]
    days: string[]
    activeWeekId: string | null
    collapsedIds: string[]
    dragOverKey: string | null
    isWorkoutInLibrary: (w: any) => boolean
  }>()

  const emit = defineEmits<{
    'toggle-collapsed': [id: string]
    'edit-block': [block: any]
    'remove-block': [id: string]
    'select-week': [id: string]
    'duplicate-week': [blockId: string, weekId: string]
    'edit-week': [blockId: string, week: any]
    'add-workout': [weekId: string, dayIndex: number]
    'add-note': [weekId: string, dayIndex: number]
    'edit-workout': [weekId: string, dayIndex: number, workout: any]
    'remove-workout': [weekId: string, workoutId: string]
    'copy-to-library': [workout: any]
    dragover: [weekId: string, dayIndex: number]
    dragleave: [weekId: string, dayIndex: number, event: DragEvent]
    drop: [weekId: string, dayIndex: number, event: DragEvent]
  }>()

  function isCollapsed(id: string) {
    return props.collapsedIds.includes(id)
  }

  function orderedWeeks(block: any) {
    return [...(block.weeks || [])].sort((a, b) => a.weekNumber - b.weekNumber)
  }

  function getWorkouts(week: any, dayIndex: number) {
    return (week.workouts || [])
      .filter((w: any) => w.dayIndex === dayIndex)
      .sort((a: any, b: any) => (a.order || 0) - (b.order || 0))
  }

  function getBlockSummary(block: any) {
    const weeks = block.weeks?.length || 0
    const workouts = block.weeks?.reduce(
      (sum: number, w: any) => sum + (w.workouts?.length || 0),
      0
    )
    return t.value('architect_block_summary', { weeks, items: workouts || 0 })
  }

  function getWeekRowSurface(week: any) {
    const tone = week.weekNumber % 2 === 0 ? 'bg-muted' : 'bg-default'
    return props.activeWeekId === week.id ? `${tone} bg-primary/5` : tone
  }

  function getWeekSummary(week: any) {
    const workouts = week.workouts || []
    return {
      scheduledMinutes: workouts.reduce(
        (sum: number, w: any) => sum + Math.round((w.durationSec || 0) / 60),
        0
      ),
      scheduledTss: workouts.reduce((sum: number, w: any) => sum + Math.round(w.tss || 0), 0)
    }
  }

  function getCompletion(week: any, metric: 'minutes' | 'tss') {
    const summary = getWeekSummary(week)
    const target = metric === 'minutes' ? week.volumeTargetMinutes || 0 : week.tssTarget || 0
    const actual = metric === 'minutes' ? summary.scheduledMinutes : summary.scheduledTss
    if (!target) return actual ? 100 : 0
    return Math.min(100, Math.round((actual / target) * 100))
  }

  function getZoneBars(week: any, type: 'power' | 'hr') {
    const distribution = calculateWeekZoneDistribution(week.workouts || [], type)
    const maxDuration = Math.max(...distribution, 1)
    return distribution.map((duration, index) => ({
      zoneIndex: index + 1,
      duration,
      color: ZONE_COLORS[index],
      height: duration ? Math.max(10, Math.round((duration / maxDuration) * 100)) : 4
    }))
  }

  function formatMinutes(minutes: number) {
    const safeMinutes = Math.max(0, Math.round(minutes || 0))
    const hours = Math.floor(safeMinutes / 60)
    const remainder = safeMinutes % 60
    if (!hours) return `${remainder}m`
    if (!remainder) return `${hours}h`
    return `${hours}h ${remainder}m`
  }

  function getAddMenuItems(weekId: string, dayIndex: number) {
    return [
      [
        {
          label: t.value('architect_new_workout'),
          icon: 'i-ph-person-simple-bike-bold',
          onSelect: () => emit('add-workout', weekId, dayIndex)
        },
        {
          label: t.value('architect_new_note'),
          icon: 'i-ph-file-text-bold',
          onSelect: () => emit('add-note', weekId, dayIndex)
        }
      ]
    ]
  }

  function blockTypeLabel(type: string) {
    return ['PREP', 'BASE', 'BUILD', 'PEAK', 'RACE', 'TRANSITION'].includes(type)
      ? t.value(`wizard_block_type_${type.toLowerCase()}`)
      : type
  }

  function blockChrome(block: any) {
    const type = String(block.type || '').toUpperCase()
    if (type.includes('BUILD'))
      return {
        card: 'border-success/25',
        header: 'border-success/25 bg-success/10',
        badgeColor: 'success' as const
      }
    if (type.includes('PEAK'))
      return {
        card: 'border-default',
        header: 'border-default bg-elevated',
        badgeColor: 'info' as const
      }
    if (type.includes('RECOVERY') || type.includes('DELOAD') || type.includes('TAPER'))
      return {
        card: 'border-warning/25',
        header: 'border-warning/25 bg-warning/10',
        badgeColor: 'warning' as const
      }
    return {
      card: 'border-default',
      header: 'border-default bg-muted',
      badgeColor: 'neutral' as const
    }
  }
</script>
