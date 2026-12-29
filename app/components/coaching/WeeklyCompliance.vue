<template>
  <UCard :ui="{ ...mobileListCardUi, body: 'p-0 sm:p-0' }" class="overflow-hidden">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div class="flex w-full items-start justify-between gap-3">
          <h2 class="text-base font-semibold text-highlighted">
            {{ t('compliance_title') }}
          </h2>
          <UButton
            to="/coaching/athletes"
            variant="link"
            :label="t('group_all_athletes')"
            trailing-icon="i-ph-arrow-right-bold"
            class="shrink-0 p-0"
          />
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold">
          <div class="flex items-center gap-1">
            <div class="w-2 h-2 rounded-full bg-success" />
            <span>{{ t('compliance_completed') }}</span>
          </div>
          <div class="flex items-center gap-1">
            <div class="w-2 h-2 rounded-full bg-data-orange" />
            <span>{{ t('compliance_missed') }}</span>
          </div>
          <div class="flex items-center gap-1">
            <div class="w-2 h-2 rounded-full bg-data-amber" />
            <span>{{ t('compliance_partial') }}</span>
          </div>
          <div class="flex items-center gap-1">
            <div class="w-2 h-2 rounded-full bg-data-blue" />
            <span>{{ t('compliance_planned') }}</span>
          </div>
        </div>
      </div>
    </template>

    <div class="overflow-x-auto">
      <table class="w-full min-w-[34rem] table-fixed border-collapse text-left">
        <thead>
          <tr class="border-b border-default">
            <th
              class="w-32 py-3 px-3 text-xs font-medium text-muted sm:w-44 sticky left-0 bg-default z-10 border-r border-default"
            >
              {{ t('team_role_athlete') }}
            </th>
            <th
              v-for="day in weekDays"
              :key="day.date"
              class="py-3 text-center text-xs font-medium text-muted"
            >
              <div>{{ weekdayLabel(day.label) }}</div>
              <div class="text-2xs text-dimmed">
                {{
                  formatLocalizedDate(day.date, {
                    month: 'short',
                    day: 'numeric',
                    timeZone: 'UTC'
                  })
                }}
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="athlete in athletes" :key="athlete.id">
            <!-- Main Row -->
            <tr
              data-mouse-shortcut
              class="border-b border-default hover:bg-muted transition-colors cursor-pointer"
              :class="{
                'bg-primary/10': expandedAthleteId === athlete.id
              }"
              @click="
                () => {
                  void toggleExpand(athlete.id)
                }
              "
            >
              <td
                class="py-3 pl-2 pr-2 sm:px-3 sticky left-0 bg-default z-10 border-r border-default"
              >
                <div class="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    class="flex size-6 shrink-0 items-center justify-center text-dimmed"
                    :aria-label="athlete.name"
                    :aria-expanded="expandedAthleteId === athlete.id"
                    @click.stop="toggleExpand(athlete.id)"
                  >
                    <UIcon
                      :name="
                        expandedAthleteId === athlete.id
                          ? 'i-ph-caret-down-bold'
                          : 'i-ph-caret-right-bold'
                      "
                      class="size-3.5"
                    />
                  </button>
                  <UAvatar
                    :src="athlete.image"
                    :alt="athlete.name"
                    size="xs"
                    class="max-sm:hidden"
                  />
                  <NuxtLink
                    :to="`/coaching/athletes/${athlete.id}`"
                    class="line-clamp-2 min-w-0 text-xs sm:text-sm font-semibold leading-tight hover:underline"
                    :title="athlete.name"
                    @click.stop
                  >
                    {{ athlete.name }}
                  </NuxtLink>
                </div>
              </td>
              <td v-for="(day, idx) in athlete.compliance" :key="idx" class="py-3">
                <div class="flex items-center justify-center">
                  <UTooltip :text="getStatusTooltip(day)">
                    <div
                      role="img"
                      :aria-label="getStatusTooltip(day)"
                      class="w-8 h-8 rounded-lg flex items-center justify-center transition-all"
                      :class="getStatusClasses(day.status)"
                    >
                      <UIcon :name="getStatusIcon(day.status)" class="w-4 h-4" />
                    </div>
                  </UTooltip>
                </div>
              </td>
            </tr>

            <!-- Expanded Detail Row -->
            <tr v-if="expandedAthleteId === athlete.id">
              <td
                :colspan="weekDays.length + 1"
                class="p-3 sm:p-6 bg-muted border-b border-default"
              >
                <div class="sticky left-3 w-[calc(100vw-4rem)] max-w-4xl sm:static sm:w-auto">
                  <CoachingAthleteCard
                    :athlete="athlete.fullData || athlete"
                    @view="viewAthlete"
                    @act-as="actAsAthlete"
                  />
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const props = defineProps<{
    athletes: any[]
    weekDays: any[]
  }>()

  const { formatLocalizedDate } = useLocalizedDate()
  const { t } = useTranslate('coaching')
  const expandedAthleteId = ref<string | null>(null)
  const coachingStore = useCoachingStore()

  function viewAthlete(athlete: any) {
    void navigateTo(`/coaching/athletes/${athlete.id}`)
  }

  function actAsAthlete(athlete: any) {
    coachingStore.startActingAs(
      athlete.id,
      athlete.name || athlete.email || t.value('team_role_athlete')
    )
  }

  function toggleExpand(id: string) {
    if (expandedAthleteId.value === id) {
      expandedAthleteId.value = null
    } else {
      expandedAthleteId.value = id
    }
  }

  // The API names weekdays in English; any date with that weekday gives the local name.
  const WEEKDAY_DATES: Record<string, string> = {
    Mon: '2024-01-01',
    Tue: '2024-01-02',
    Wed: '2024-01-03',
    Thu: '2024-01-04',
    Fri: '2024-01-05',
    Sat: '2024-01-06',
    Sun: '2024-01-07'
  }

  function weekdayLabel(label: string) {
    const date = WEEKDAY_DATES[label]
    return date ? formatLocalizedDate(date, { weekday: 'short', timeZone: 'UTC' }) : label
  }

  function getStatusIcon(status: string) {
    switch (status) {
      case 'completed':
        return 'i-ph-check-circle-bold'
      case 'partially_completed':
        return 'i-ph-minus-circle-bold'
      case 'unscheduled_completed':
        return 'i-ph-plus-circle-bold'
      case 'missed':
        return 'i-ph-x-circle-bold'
      case 'skipped':
        return 'i-ph-skip-forward-bold'
      case 'planned':
        return 'i-ph-calendar-dots-bold'
      default:
        return 'i-ph-minus-bold'
    }
  }

  function getStatusClasses(status: string) {
    switch (status) {
      case 'completed':
        return 'bg-success/10 text-success ring-1 ring-success/25'
      case 'partially_completed':
        return 'bg-warning/10 text-warning ring-1 ring-warning/25'
      case 'unscheduled_completed':
        return 'bg-success/10 text-success ring-1 ring-success/25'
      case 'missed':
        return 'bg-warning/10 text-warning ring-1 ring-warning/25'
      case 'skipped':
        return 'bg-muted text-muted'
      case 'planned':
        return 'bg-elevated text-info border border-dashed border-default'
      default:
        return 'bg-muted text-dimmed'
    }
  }

  function getStatusTooltip(day: any) {
    if (day.status === 'completed') return t.value('compliance_completed_as_planned')
    if (day.status === 'partially_completed') return t.value('compliance_partially_completed')
    if (day.status === 'unscheduled_completed') return t.value('compliance_unscheduled')
    if (day.status === 'missed') return t.value('compliance_missed_workout')
    if (day.status === 'skipped') return t.value('compliance_skipped_workout')
    if (day.status === 'planned') return t.value('compliance_planned_workout')
    return t.value('compliance_no_activity')
  }
</script>
