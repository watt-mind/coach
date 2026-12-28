<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { isUsableSlot } from '#shared/availability-slots'
  import { WORKOUT_ICONS } from '~/utils/activity-types'

  const props = defineProps<{
    initialAvailability: any[]
    loading?: boolean
  }>()

  const { t } = useTranslate('settings')
  const emit = defineEmits(['save'])
  const toast = useToast()

  const days = computed(() =>
    ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) =>
      t.value(`availability_day_${day}`)
    )
  )

  const displayOrder = [1, 2, 3, 4, 5, 6, 0]

  const availability = ref<any[]>([])
  let initialDays = new Map<number, string>()

  const accessActivities = {
    gymAccess: ['Gym', 'WeightTraining', 'Crossfit'],
    bikeAccess: ['Ride', 'VirtualRide', 'MountainBikeRide', 'GravelRide']
  }
  type Access = keyof typeof accessActivities
  const accessKeys = Object.keys(accessActivities) as Access[]

  const names = (slot: any, access: Access) =>
    Boolean(slot.activityTypes?.some((type: string) => accessActivities[access].includes(type)))

  /** The access that the activities of each session named when the week was loaded. */
  let loadedAccess = new Map<string, Access[]>()

  function initialize() {
    const data = [...props.initialAvailability]
    const result = []

    for (const dayIdx of displayOrder) {
      const existing = data.find((d) => d.dayOfWeek === dayIdx)
      if (existing) {
        result.push({
          ...existing,
          // Sessions saved by the chat have no ID
          slots: (Array.isArray(existing.slots) ? existing.slots : []).map((slot: any) => ({
            ...slot,
            id: slot.id || crypto.randomUUID()
          }))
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
    initialDays = new Map(result.map((day) => [day.dayOfWeek, JSON.stringify(day)]))
    loadedAccess = new Map(
      result.flatMap((day) =>
        day.slots.map((slot: any) => [slot.id, accessKeys.filter((key) => names(slot, key))])
      )
    )
  }

  watch(() => props.initialAvailability, initialize, { immediate: true })

  const dayName = (day: any) => days.value[day.dayOfWeek === 0 ? 6 : day.dayOfWeek - 1]

  /** Days saved without sessions can still name the times of day when the athlete can train. */
  function timesOfDay(day: any) {
    return ['morning', 'afternoon', 'evening']
      .filter((time) => day[time])
      .map((time) => t.value(`availability_time_${time}`))
      .join(', ')
  }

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
    const [removed] = day.slots.splice(index, 1)
    if (day.slots.length === 0) return Object.assign(day, restDayFlags)
    for (const key of accessKeys) if (names(removed, key)) day[key] = false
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

  function getAvailability() {
    return availability.value.map((day) => {
      if (!day.slots?.length) return { ...day }

      // The page only edits activities. Access that they don't name (as set in the chat) stays
      // with its session, unless the athlete took the activity that names it off the day.
      const access = {} as Record<Access, boolean>
      let slots: any[] = day.slots
      for (const key of accessKeys) {
        const lost = (slot: any) =>
          !names(slot, key) && Boolean(loadedAccess.get(slot.id)?.includes(key))
        const removed = slots.some(lost)
        slots = slots.map((s) => (lost(s) ? { ...s, [key]: false } : s))
        access[key] =
          slots.some((s) => names(s, key)) ||
          (!removed && Boolean(day[key]) && slots.some((s) => s[key]))
      }

      return {
        ...day,
        slots,
        morning: slots.some((s: any) => parseInt((s.startTime || '0').split(':')[0]) < 12),
        afternoon: slots.some((s: any) => {
          const h = parseInt((s.startTime || '0').split(':')[0])
          return h >= 12 && h < 17
        }),
        evening: slots.some((s: any) => parseInt((s.startTime || '0').split(':')[0]) >= 17),
        ...access,
        indoorOnly: slots.every((s: any) => s.indoorOnly)
      }
    })
  }

  /**
   * The days edited here, so that a save keeps what was changed elsewhere. Null if one is invalid.
   * Days without a record are shown as rest days, so the first save stores them as such.
   */
  function getChangedDays() {
    const changed = availability.value
      .filter((day) => JSON.stringify(day) !== initialDays.get(day.dayOfWeek))
      .map((day) => day.dayOfWeek)
    const days = getAvailability().filter((day) => changed.includes(day.dayOfWeek))
    const invalid = days.find((day) => !(day.slots || []).every(isUsableSlot))
    if (invalid) {
      toast.add({
        title: dayName(invalid),
        description: t.value('availability_invalid_session'),
        color: 'error'
      })
      return null
    }
    if (days.length === 0) return days
    return [...days, ...unsavedRestDays(changed)]
  }

  function unsavedRestDays(changed: number[] = []) {
    return availability.value
      .filter(
        ({ dayOfWeek }) =>
          !changed.includes(dayOfWeek) &&
          !props.initialAvailability.some((day) => day.dayOfWeek === dayOfWeek)
      )
      .map((day) => ({ ...day, ...restDayFlags, isNew: true }))
  }

  function save() {
    const days = getChangedDays()
    // Saving the week also stores the rest days that it shows
    if (days) emit('save', days.length ? days : unsavedRestDays())
  }

  defineExpose({ getChangedDays })

  const { activityTypeLabel } = useEnumLabel()

  const activityTypes = computed(() =>
    Object.keys(WORKOUT_ICONS)
      .sort()
      .map((type) => ({
        label: activityTypeLabel(type),
        value: type,
        icon: WORKOUT_ICONS[type]
      }))
  )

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
  <div class="divide-y divide-default border-t border-default" :inert="loading">
    <!-- Inert during a save: it reloads the week, which would discard what was typed meanwhile -->
    <div v-for="day in availability" :key="day.dayOfWeek" class="px-4 py-3 sm:px-5">
      <div class="flex items-center gap-2">
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
          <h3 class="text-sm font-semibold text-highlighted">{{ dayName(day) }}</h3>
          <UBadge v-if="day.slots?.length > 0" size="xs" variant="subtle" color="primary">
            {{ day.slots.length }}
          </UBadge>
          <span v-else class="text-xs font-medium text-muted">{{
            timesOfDay(day) || t('availability_rest_day')
          }}</span>
        </div>

        <UDropdownMenu
          :items="[
            ...templateGroups.map((group) => [
              { label: t(group.labelKey), type: 'label' as const },
              ...group.items.map(({ labelKey, ...template }) => ({
                label: t(labelKey),
                icon: template.activityTypes[0]
                  ? WORKOUT_ICONS[template.activityTypes[0]]
                  : 'i-ph-plus-bold',
                onSelect: () => addSlot(day, template)
              }))
            ]),
            [
              {
                label: t('availability_custom_session'),
                icon: 'i-ph-sliders-horizontal-bold',
                onSelect: () => addSlot(day)
              }
            ]
          ]"
          :content="{ align: 'end' }"
        >
          <UButton
            variant="outline"
            color="neutral"
            icon="i-ph-plus-bold"
            size="sm"
            :aria-label="`${dayName(day)}: ${t('availability_add_session')}`"
          >
            <span class="hidden sm:inline">{{ t('availability_add_session') }}</span>
          </UButton>
        </UDropdownMenu>
        <UDropdownMenu
          :items="[
            [
              {
                label: t('availability_copy_weekdays'),
                icon: 'i-ph-copy-bold',
                onSelect: () => copyToWeekdays(day)
              },
              {
                label: t('availability_clear_day'),
                icon: 'i-ph-trash-bold',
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
            icon="i-ph-dots-three-bold"
            size="sm"
          />
        </UDropdownMenu>
      </div>

      <div
        v-if="day.slots?.length"
        class="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3"
      >
        <div
          v-for="(slot, idx) in day.slots"
          :key="slot.id"
          class="bg-muted rounded-lg p-3 sm:p-4 group/slot"
        >
          <div class="space-y-4">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 flex-1">
                <UIcon name="i-ph-calendar-dots-bold" class="size-4 text-muted" />
                <UInput
                  v-model="slot.name"
                  :aria-label="t('availability_session_name')"
                  size="sm"
                  variant="none"
                  class="font-semibold text-highlighted p-0 h-auto text-base flex-1"
                  :placeholder="t('availability_session_name')"
                />
              </div>
              <UButton
                :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                color="error"
                variant="ghost"
                icon="i-ph-x-bold"
                size="xs"
                class="lg:opacity-0 group-hover/slot:opacity-100 focus-visible:opacity-100 -mr-1"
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
                    <span class="text-muted text-xs">min</span>
                  </template>
                </UInput>
              </UFormField>
            </div>

            <USelectMenu
              v-model="slot.activityTypes"
              :aria-label="`${slot.name || t('availability_session_name')}: ${$t({ key: 'sports', ns: 'a11y' })}`"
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
                  'bg-default shadow-sm border border-default rounded-xl overflow-hidden p-1',
                item: 'rounded-lg cursor-pointer'
              }"
            />

            <div class="flex items-center justify-between pt-2 border-t border-default">
              <div class="flex items-center gap-1">
                <UTooltip :text="t('availability_force_indoor')">
                  <UButton
                    :aria-pressed="slot.indoorOnly"
                    :color="slot.indoorOnly ? 'primary' : 'neutral'"
                    :variant="slot.indoorOnly ? 'subtle' : 'ghost'"
                    icon="i-ph-house-bold"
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
                <UiSportIcon
                  v-for="type in (slot.activityTypes as string[])?.slice(0, 3)"
                  :key="type"
                  :type="type"
                  size="xs"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="flex justify-end p-4 sm:px-5">
      <UButton
        color="primary"
        :label="t('availability_save_week')"
        icon="i-ph-seal-check-bold"
        :loading="loading"
        @click="
          () => {
            void save()
          }
        "
      />
    </div>
  </div>
</template>
