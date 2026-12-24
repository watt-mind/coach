<template>
  <UCard :ui="{ ...mobileListCardUi, body: 'p-0 sm:p-0' }" class="overflow-hidden">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 class="text-sm font-black uppercase tracking-widest text-neutral-500">
          {{ t('compliance_title') }}
        </h3>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-bold uppercase">
          <div class="flex items-center gap-1">
            <div class="w-2 h-2 rounded-full bg-green-500" />
            <span>{{ t('compliance_completed') }}</span>
          </div>
          <div class="flex items-center gap-1">
            <div class="w-2 h-2 rounded-full bg-orange-500" />
            <span>{{ t('compliance_missed') }}</span>
          </div>
          <div class="flex items-center gap-1">
            <div class="w-2 h-2 rounded-full bg-yellow-500" />
            <span>{{ t('compliance_partial') }}</span>
          </div>
          <div class="flex items-center gap-1">
            <div class="w-2 h-2 rounded-full bg-blue-500" />
            <span>{{ t('compliance_planned') }}</span>
          </div>
        </div>
      </div>
    </template>

    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr
            class="border-b border-gray-100 dark:border-gray-800 bg-neutral-50/50 dark:bg-neutral-900/50"
          >
            <th
              class="py-3 px-4 text-[10px] font-black uppercase tracking-wider text-neutral-400 min-w-[132px] sm:min-w-[160px] sticky left-0 bg-white dark:bg-gray-900 z-10 shadow-[2px_0_5px_rgba(0,0,0,0.05)]"
            >
              {{ t('team_role_athlete') }}
            </th>
            <th
              v-for="day in weekDays"
              :key="day.date"
              class="py-3 px-2 text-center text-[10px] font-black uppercase tracking-wider text-neutral-400 min-w-[80px]"
            >
              <div>{{ weekdayLabel(day.label) }}</div>
              <div class="text-[9px] opacity-50">
                {{
                  formatLocalizedDate(day.date, {
                    month: 'short',
                    day: 'numeric',
                    timeZone: timezone
                  })
                }}
              </div>
            </th>
            <th
              class="py-3 px-4 text-right text-[10px] font-black uppercase tracking-wider text-neutral-400"
            >
              {{ t('compliance_actions') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="athlete in athletes" :key="athlete.id">
            <!-- Main Row -->
            <tr
              class="border-b border-gray-50 dark:border-gray-800/50 hover:bg-neutral-50/30 dark:hover:bg-neutral-800/10 transition-colors cursor-pointer"
              :class="{
                'bg-primary-50/30 dark:bg-primary-950/10': expandedAthleteId === athlete.id
              }"
              @click="
                () => {
                  void toggleExpand(athlete.id)
                }
              "
            >
              <td
                class="max-w-[132px] py-3 pl-3 pr-2 sm:max-w-none sm:px-4 sticky left-0 bg-white dark:bg-gray-900 z-10 shadow-[2px_0_5px_rgba(0,0,0,0.05)]"
              >
                <div class="flex items-center gap-2">
                  <UIcon
                    :name="
                      expandedAthleteId === athlete.id
                        ? 'i-heroicons-chevron-down'
                        : 'i-heroicons-chevron-right'
                    "
                    class="w-3.5 h-3.5 text-neutral-400 transition-transform"
                  />
                  <UAvatar :src="athlete.image" :alt="athlete.name" size="xs" />
                  <span class="text-sm font-bold truncate">{{ athlete.name }}</span>
                </div>
              </td>
              <td v-for="(day, idx) in athlete.compliance" :key="idx" class="py-3 px-2">
                <div class="flex items-center justify-center">
                  <UTooltip :text="getStatusTooltip(day)">
                    <div
                      class="w-8 h-8 rounded-lg flex items-center justify-center transition-all"
                      :class="getStatusClasses(day.status)"
                    >
                      <UIcon :name="getStatusIcon(day.status)" class="w-4 h-4" />
                    </div>
                  </UTooltip>
                </div>
              </td>
              <td class="py-3 px-4 text-right">
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-heroicons-user-circle"
                  size="xs"
                  :label="t('compliance_profile')"
                  class="font-bold"
                  @click.stop="goToProfile(athlete.id)"
                />
              </td>
            </tr>

            <!-- Expanded Detail Row -->
            <tr v-if="expandedAthleteId === athlete.id">
              <td
                :colspan="weekDays.length + 2"
                class="p-6 bg-neutral-50/50 dark:bg-neutral-900/30 border-b border-gray-100 dark:border-gray-800"
              >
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
        return 'i-heroicons-check-circle-solid'
      case 'partially_completed':
        return 'i-heroicons-minus-circle-solid'
      case 'unscheduled_completed':
        return 'i-heroicons-bolt-solid'
      case 'missed':
        return 'i-heroicons-x-circle-solid'
      case 'planned':
        return 'i-heroicons-calendar-days'
      default:
        return 'i-heroicons-minus'
    }
  }

  function getStatusClasses(status: string) {
    switch (status) {
      case 'completed':
        return 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400 ring-1 ring-green-200 dark:ring-green-800'
      case 'partially_completed':
        return 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400 ring-1 ring-yellow-200 dark:ring-yellow-800'
      case 'unscheduled_completed':
        return 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/20 dark:text-emerald-400 ring-1 ring-emerald-100 dark:ring-emerald-800/50'
      case 'missed':
        return 'bg-orange-100 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 ring-1 ring-orange-200 dark:ring-orange-800'
      case 'planned':
        return 'bg-blue-50 text-blue-500 dark:bg-blue-900/20 dark:text-blue-400 border border-dashed border-blue-200 dark:border-blue-800'
      default:
        return 'bg-neutral-50 text-neutral-300 dark:bg-neutral-800/20 dark:text-neutral-700'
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
