<template>
  <UCard :ui="{ ...mobileListCardUi, body: 'p-0 sm:p-0' }" class="overflow-hidden">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('compliance_title') }}
        </h2>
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
          <tr class="border-b border-default bg-muted">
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
                    timeZone: timezone
                  })
                }}
              </div>
            </th>
            <th class="w-10">
              <span class="sr-only">{{ t('compliance_actions') }}</span>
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
                  <UIcon
                    :name="
                      expandedAthleteId === athlete.id
                        ? 'i-ph-caret-down-bold'
                        : 'i-ph-caret-right-bold'
                    "
                    class="w-3.5 h-3.5 shrink-0 text-dimmed transition-transform"
                  />
                  <UAvatar
                    :src="athlete.image"
                    :alt="athlete.name"
                    size="xs"
                    class="max-sm:hidden"
                  />
                  <button
                    type="button"
                    class="line-clamp-2 min-w-0 break-words text-left text-sm font-semibold leading-tight"
                    :title="athlete.name"
                    :aria-expanded="expandedAthleteId === athlete.id"
                  >
                    {{ athlete.name }}
                  </button>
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
              <td class="py-3 pr-2 text-right">
                <UButton
                  color="neutral"
                  variant="ghost"
                  icon="i-ph-user-circle-bold"
                  size="sm"
                  :aria-label="`${t('compliance_profile')}: ${athlete.name}`"
                  :title="t('compliance_profile')"
                  @click.stop="goToProfile(athlete.id)"
                />
              </td>
            </tr>

            <!-- Expanded Detail Row -->
            <tr v-if="expandedAthleteId === athlete.id">
              <td :colspan="weekDays.length + 2" class="p-6 bg-muted border-b border-default">
                <div class="max-w-4xl">
                  <CoachingAthleteCard :athlete="athlete.fullData || athlete" />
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

  const { timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const { t } = useTranslate('coaching')
  const router = useRouter()
  const expandedAthleteId = ref<string | null>(null)

  function toggleExpand(id: string) {
    if (expandedAthleteId.value === id) {
      expandedAthleteId.value = null
    } else {
      expandedAthleteId.value = id
    }
  }

  function goToProfile(id: string) {
    router.push(`/coaching/athletes/${id}`)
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
    if (day.status === 'planned') return t.value('compliance_planned_workout')
    return t.value('compliance_no_activity')
  }
</script>
