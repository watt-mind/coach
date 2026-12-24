<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { WORKOUT_ICONS } from '~/utils/activity-types'

  const props = defineProps<{
    initialAvailability: any[]
    loading?: boolean
  }>()

  const { t } = useTranslate('settings')
  const emit = defineEmits(['save'])

  const days = computed(() =>
    ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) =>
      t.value(`availability_day_${day}`)
    )
  )

  const displayOrder = [1, 2, 3, 4, 5, 6, 0]

  const availability = ref<any[]>([])

  function initialize() {
    const data = [...props.initialAvailability]
    const result = []

    for (const dayIdx of displayOrder) {
      const existing = data.find((d) => d.dayOfWeek === dayIdx)
      if (existing) {
        result.push({
          ...existing,
          slots: Array.isArray(existing.slots) ? existing.slots : []
        })
      } else {
        result.push({
          dayOfWeek: dayIdx,
          slots: [],
          notes: ''
        })
      }
    }
    availability.value = result
  }

  watch(() => props.initialAvailability, initialize, { immediate: true })

  function addSlot(day: any, template?: any) {
    if (!day.slots) day.slots = []

    const newSlot = template
      ? { ...template, id: crypto.randomUUID() }
      : {
          id: crypto.randomUUID(),
          name: 'Training Session',
          startTime: '07:00',
          duration: 60,
          activityTypes: [],
          gymAccess: false,
          bikeAccess: true,
          indoorOnly: false
        }

    day.slots.push(newSlot)
    day.slots.sort((a: any, b: any) => (a.startTime || '0').localeCompare(b.startTime || '0'))
  }

  // Records without slots keep their stored windows and access, so those are only
  // reset when the athlete empties a day themselves.
  const restDayFlags = {
    morning: false,
    afternoon: false,
    evening: false,
    gymAccess: false,
    bikeAccess: false,
    indoorOnly: false
  }

  function removeSlot(day: any, index: number) {
    day.slots.splice(index, 1)
    if (day.slots.length === 0) Object.assign(day, restDayFlags)
  }

  function clearDay(day: any) {
    Object.assign(day, restDayFlags, { slots: [] })
  }

  function copyToWeekdays(day: any) {
    const weekdayIndices = [1, 2, 3, 4, 5]
    availability.value.forEach((d) => {
      if (weekdayIndices.includes(d.dayOfWeek) && d.dayOfWeek !== day.dayOfWeek) {
        d.slots = JSON.parse(JSON.stringify(day.slots))
        d.notes = day.notes
        for (const flag of Object.keys(restDayFlags)) d[flag] = day[flag]
      }
    })
  }

  function save() {
    const dataToSave = availability.value.map((day) => {
      const slots = day.slots || []
      if (slots.length === 0) return { ...day }
      return {
        ...day,
        morning: slots.some((s: any) => parseInt((s.startTime || '0').split(':')[0]) < 12),
        afternoon: slots.some((s: any) => {
          const h = parseInt((s.startTime || '0').split(':')[0])
          return h >= 12 && h < 17
        }),
        evening: slots.some((s: any) => parseInt((s.startTime || '0').split(':')[0]) >= 17),
        gymAccess: slots.some((s: any) =>
          s.activityTypes?.some((t: string) => ['Gym', 'WeightTraining', 'Crossfit'].includes(t))
        ),
        bikeAccess: slots.some((s: any) =>
          s.activityTypes?.some((t: string) =>
            ['Ride', 'VirtualRide', 'MountainBikeRide', 'GravelRide'].includes(t)
          )
        ),
        indoorOnly: slots.every((s: any) => s.indoorOnly)
      }
    })
    emit('save', dataToSave)
  }

  const activityTypes = Object.keys(WORKOUT_ICONS)
    .sort()
    .map((type) => ({
      label: type,
      value: type,
      icon: WORKOUT_ICONS[type]
    }))

  const templateGroups = [
    {
      labelKey: 'availability_group_endurance',
      items: [
        {
          name: 'Morning Run',
          labelKey: 'availability_template_morning_run',
          startTime: '07:00',
          duration: 45,
          activityTypes: ['Run', 'TrailRun'],
          indoorOnly: false
        },
        {
          name: 'Evening Ride',
          labelKey: 'availability_template_evening_ride',
          startTime: '18:00',
          duration: 90,
          activityTypes: ['Ride', 'VirtualRide'],
          indoorOnly: false
        },
        {
          name: 'Swim Session',
          labelKey: 'availability_template_swim',
          startTime: '06:30',
          duration: 60,
          activityTypes: ['Swim'],
          indoorOnly: false
        },
        {
          name: 'Long Weekend Session',
          labelKey: 'availability_template_long_weekend',
          startTime: '09:00',
          duration: 180,
          activityTypes: ['Ride', 'Run', 'GravelRide'],
          indoorOnly: false
        }
      ]
    },
    {
      labelKey: 'availability_group_strength',
      items: [
        {
          name: 'Gym Workout',
          labelKey: 'availability_template_gym',
          startTime: '17:00',
          duration: 60,
          activityTypes: ['Gym', 'WeightTraining'],
          indoorOnly: true
        },
        {
          name: 'HIIT / Crossfit',
          labelKey: 'availability_template_hiit',
          startTime: '12:00',
          duration: 45,
          activityTypes: ['HIIT', 'Crossfit'],
          indoorOnly: true
        }
      ]
    },
    {
      labelKey: 'availability_group_recovery',
      items: [
        {
          name: 'Yoga / Mobility',
          labelKey: 'availability_template_yoga',
          startTime: '20:00',
          duration: 30,
          activityTypes: ['Yoga', 'Pilates'],
          indoorOnly: true
        },
        {
          name: 'Recovery Walk',
          labelKey: 'availability_template_walk',
          startTime: '12:00',
          duration: 30,
          activityTypes: ['Walk', 'Active Recovery'],
          indoorOnly: false
        }
      ]
    },
    {
      labelKey: 'availability_group_lifestyle',
      items: [
        {
          name: 'Commute',
          labelKey: 'availability_template_commute',
          startTime: '08:00',
          duration: 30,
          activityTypes: ['Ride', 'Walk', 'Commute'],
          indoorOnly: false
        }
      ]
    }
  ]
</script>

<template>
  <div class="space-y-4">
    <div
      v-for="day in availability"
      :key="day.dayOfWeek"
      class="flex flex-col gap-6 p-4 sm:p-6 bg-neutral-50/50 dark:bg-neutral-900/20 border-b border-neutral-100 dark:border-neutral-800/50 transition-all hover:bg-neutral-100/50 dark:hover:bg-neutral-900/40 group/day first:rounded-t-2xl last:rounded-b-2xl last:border-b-0"
    >
      <!-- Row 1: Header (Day Info & Controls) -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between w-full gap-3 sm:gap-4">
        <!-- Top Row on Mobile: Day + Badge and More Options -->
        <div class="flex items-center justify-between sm:justify-start w-full sm:w-auto gap-4">
          <div class="flex items-center gap-3">
            <h3
              class="font-bold text-lg sm:text-xl text-neutral-900 dark:text-white group-hover/day:text-primary-600 dark:group-hover/day:text-primary-400 transition-colors"
            >
              {{ days[day.dayOfWeek === 0 ? 6 : day.dayOfWeek - 1] }}
            </h3>
            <div class="flex items-center gap-2">
              <UBadge
                v-if="day.slots?.length > 0"
                size="xs"
                variant="subtle"
                color="primary"
                class="font-black px-1.5 py-0"
              >
                {{ day.slots.length }}
              </UBadge>
              <span
                v-else
                class="text-[10px] font-bold text-neutral-400 uppercase tracking-widest"
                >{{ t('availability_rest_day') }}</span
              >
            </div>
          </div>

          <!-- Ellipsis on mobile only (Right aligned) -->
          <div class="sm:hidden">
            <UDropdownMenu
              :items="[
                [
                  {
                    label: t('availability_copy_weekdays'),
                    icon: 'i-heroicons-document-duplicate',
                    onSelect: () => copyToWeekdays(day)
                  },
                  {
                    label: t('availability_clear_day'),
                    icon: 'i-heroicons-trash',
                    color: 'error',
                    onSelect: () => clearDay(day)
                  }
                ]
              ]"
              :content="{ align: 'end' }"
            >
              <UButton
                :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                color="neutral"
                variant="ghost"
                icon="i-heroicons-ellipsis-horizontal"
                size="sm"
              />
            </UDropdownMenu>
          </div>
        </div>

        <!-- Add Session and Desktop controls -->
        <div class="flex items-center gap-2 w-full sm:w-auto">
          <UDropdownMenu
            :items="[
              ...templateGroups.map((group) => [
                { label: t(group.labelKey), type: 'label' as const },
                ...group.items.map(({ labelKey, ...template }) => ({
                  label: t(labelKey),
                  icon: template.activityTypes[0]
                    ? WORKOUT_ICONS[template.activityTypes[0]]
                    : 'i-heroicons-plus',
                  onSelect: () => addSlot(day, template)
                }))
              ]),
              [
                {
                  label: t('availability_custom_session'),
                  icon: 'i-heroicons-sparkles',
                  onSelect: () => addSlot(day)
                }
              ]
            ]"
            class="w-full sm:w-auto"
            :content="{ align: 'end' }"
          >
            <UButton
              variant="soft"
              color="primary"
              icon="i-heroicons-plus"
              size="sm"
              class="w-full sm:w-auto justify-center sm:justify-start"
              :label="t('availability_add_session')"
            />
          </UDropdownMenu>

          <!-- Ellipsis on desktop only -->
          <div class="hidden sm:block">
            <UDropdownMenu
              :items="[
                [
                  {
                    label: t('availability_copy_weekdays'),
                    icon: 'i-heroicons-document-duplicate',
                    onSelect: () => copyToWeekdays(day)
                  },
                  {
                    label: t('availability_clear_day'),
                    icon: 'i-heroicons-trash',
                    color: 'error',
                    onSelect: () => clearDay(day)
                  }
                ]
              ]"
              :content="{ align: 'end' }"
            >
              <UButton
                :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                color="neutral"
                variant="ghost"
                icon="i-heroicons-ellipsis-horizontal"
                size="sm"
              />
            </UDropdownMenu>
          </div>
        </div>
      </div>

      <!-- Row 2: Sessions -->
      <div class="w-full">
        <div
          v-if="!day.slots || day.slots.length === 0"
          class="h-full min-h-[64px] flex items-center p-4 bg-white/5 dark:bg-neutral-800/10 rounded-xl border border-dashed border-neutral-200/50 dark:border-neutral-800/50"
        >
          <div class="flex items-center gap-3 text-neutral-400 dark:text-neutral-500">
            <UIcon name="i-lucide-moon" class="size-4" />
            <span class="text-xs font-medium italic">{{ t('availability_no_sessions') }}</span>
          </div>
        </div>

        <div v-else class="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-6">
          <div
            v-for="(slot, idx) in day.slots"
            :key="slot.id"
            class="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 sm:p-5 shadow-sm group/slot transition-all hover:shadow-md hover:ring-1 hover:ring-primary-500/20 hover:border-primary-500/50"
          >
            <div class="space-y-4">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 flex-1">
                  <UIcon name="i-lucide-calendar-range" class="size-4 text-primary-500" />
                  <UInput
                    v-model="slot.name"
                    size="sm"
                    variant="none"
                    class="font-bold text-neutral-900 dark:text-white p-0 h-auto text-base flex-1"
                    :placeholder="t('availability_session_name')"
                  />
                </div>
                <UButton
                  :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                  color="error"
                  variant="ghost"
                  icon="i-heroicons-x-mark"
                  size="xs"
                  class="opacity-0 group-hover/slot:opacity-100 transition-opacity -mr-1"
                  @click="
                    () => {
                      void removeSlot(day, idx as number)
                    }
                  "
                />
              </div>

              <div class="flex flex-row items-start gap-4">
                <UFormField :label="t('availability_start_time')" class="flex-1">
                  <UInput v-model="slot.startTime" type="time" size="sm" class="w-full" />
                </UFormField>
                <UFormField :label="t('availability_duration')" class="flex-1">
                  <UInput v-model="slot.duration" type="number" size="sm" class="w-full">
                    <template #trailing>
                      <span class="text-gray-500 dark:text-gray-400 text-xs">min</span>
                    </template>
                  </UInput>
                </UFormField>
              </div>

              <USelectMenu
                v-model="slot.activityTypes"
                multiple
                :items="activityTypes"
                size="sm"
                :placeholder="t('availability_all_sports')"
                class="w-full"
                value-key="value"
                variant="outline"
                color="neutral"
                :ui="{
                  content:
                    'bg-white dark:bg-neutral-900 shadow-xl border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden p-1',
                  item: 'rounded-lg cursor-pointer'
                }"
              />

              <div
                class="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800"
              >
                <div class="flex items-center gap-1">
                  <UTooltip :text="t('availability_force_indoor')">
                    <UButton
                      :color="slot.indoorOnly ? 'primary' : 'neutral'"
                      :variant="slot.indoorOnly ? 'subtle' : 'ghost'"
                      icon="i-lucide-home"
                      size="xs"
                      :label="t('availability_indoor_only')"
                      @click="
                        () => {
                          slot.indoorOnly = !slot.indoorOnly
                        }
                      "
                    />
                  </UTooltip>
                </div>

                <div class="flex items-center gap-1.5">
                  <UIcon
                    v-for="type in (slot.activityTypes as string[])?.slice(0, 3)"
                    :key="type"
                    :name="WORKOUT_ICONS[type] || 'i-lucide-activity'"
                    class="size-3.5 text-neutral-400"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Sticky Footer -->
    <div
      class="sticky bottom-0 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-xl -mx-4 px-4 py-4 border-t border-neutral-200 dark:border-neutral-800 z-30"
    >
      <div class="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-4">
        <div class="flex items-center gap-3">
          <div
            class="size-8 rounded-lg bg-primary-100 dark:bg-primary-900/30 flex items-center justify-center text-primary-600 dark:text-primary-400"
          >
            <UIcon name="i-heroicons-bolt" class="size-5" />
          </div>
          <div class="hidden md:block">
            <p class="text-xs font-bold text-neutral-900 dark:text-white uppercase tracking-tight">
              {{ t('availability_saved_automatically') }}
            </p>
            <p class="text-[10px] text-neutral-500">
              {{ t('availability_adapts') }}
            </p>
          </div>
        </div>

        <UButton
          color="primary"
          size="lg"
          :label="t('availability_save_week')"
          icon="i-heroicons-check-badge"
          :loading="loading"
          class="min-w-[200px] shadow-lg shadow-primary-500/20 font-bold"
          @click="
            () => {
              void save()
            }
          "
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
  :deep(.n-input-none input) {
    padding-left: 0;
    padding-right: 0;
    font-size: 0.875rem;
  }
</style>
