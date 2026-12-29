<template>
  <UForm :state="state" :schema="schema" class="space-y-6" @submit="onSubmit">
    <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
      <!-- Title & Type -->
      <UFormField :label="t('form_title')" name="title" required>
        <UInput v-model="state.title" :placeholder="t('form_title_placeholder')" class="w-full" />
      </UFormField>

      <UFormField :label="t('form_type')" name="type">
        <USelect
          v-model="state.type"
          :items="typeOptions"
          :placeholder="t('form_type_placeholder')"
          class="w-full"
        />
      </UFormField>

      <UFormField :label="t('form_sub_type')" name="subType">
        <USelect
          v-model="state.subType"
          :items="subTypeOptions"
          :placeholder="t('form_sub_type_placeholder')"
          class="w-full"
        />
      </UFormField>

      <!-- Date & Priority -->
      <UFormField :label="t('form_date')" name="date" required>
        <UInput v-model="state.date" type="date" class="w-full" />
      </UFormField>

      <UFormField :label="t('form_end_date')" :help="t('form_end_date_help')" name="endDate">
        <UInput v-model="state.endDate" type="date" :min="state.date" class="w-full" />
      </UFormField>

      <UFormField :label="t('form_start_time')" name="startTime">
        <UInput v-model="state.startTime" type="time" class="w-full" />
      </UFormField>

      <UFormField
        :label="t('form_priority')"
        :help="state.subType === NO_RACE_TYPE ? t('form_priority_other_help') : undefined"
        name="priority"
      >
        <USelect v-model="state.priority" :items="priorityOptions" class="w-full" />
      </UFormField>

      <!-- Location -->
      <UFormField :label="t('form_city')" name="city">
        <UInput v-model="state.city" :placeholder="t('form_city_placeholder')" class="w-full" />
      </UFormField>

      <UFormField :label="t('form_country')" name="country">
        <UInput
          v-model="state.country"
          :placeholder="t('form_country_placeholder')"
          class="w-full"
        />
      </UFormField>

      <UFormField :label="t('form_venue')" name="location">
        <UInput
          v-model="state.location"
          :placeholder="t('form_venue_placeholder')"
          class="w-full"
        />
      </UFormField>

      <UFormField :label="t('form_website')" name="websiteUrl">
        <UInput v-model="state.websiteUrl" placeholder="https://..." class="w-full" />
      </UFormField>

      <!-- Options -->
      <div class="flex flex-wrap items-center gap-x-6 gap-y-3 pt-4">
        <UCheckbox
          v-model="state.isVirtual"
          :label="t('form_virtual')"
          :ui="{ label: 'whitespace-nowrap' }"
        />
        <UCheckbox
          v-model="state.isPublic"
          :label="t('form_public')"
          :ui="{ label: 'whitespace-nowrap' }"
        />
      </div>
    </div>

    <!-- Description -->
    <UFormField :label="t('form_description')" name="description">
      <UTextarea
        v-model="state.description"
        :placeholder="t('form_description_placeholder')"
        class="w-full"
      />
    </UFormField>

    <!-- Course Profile -->
    <div class="space-y-4">
      <h3 class="text-sm font-semibold text-highlighted">
        {{ t('form_course_profile') }}
      </h3>
      <div class="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
        <UFormField :label="t('form_distance', { unit: distanceUnit })" name="distance">
          <UInputNumber
            v-model="state.distance"
            :step-snapping="false"
            :placeholder="String(distanceInputValue(138, units))"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('form_elevation', { unit: elevationUnit })" name="elevation">
          <UInputNumber
            v-model="state.elevation"
            :placeholder="String(elevationInputValue(4230, units))"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('form_duration')" name="expectedDuration">
          <UInputNumber
            v-model="state.expectedDuration"
            placeholder="6.5"
            :step="0.1"
            :step-snapping="false"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('form_terrain')" name="terrain">
          <USelect v-model="state.terrain" :items="terrainOptions" class="w-full" />
        </UFormField>
      </div>
    </div>

    <!-- Goals Link -->
    <UFormField :label="t('form_link_goals')" name="goalIds">
      <USelect
        v-model="state.goalIds"
        :items="goalOptions"
        multiple
        :placeholder="t('form_link_goals_placeholder')"
        class="w-full"
      />
    </UFormField>

    <div class="flex justify-end gap-3 pt-4">
      <UButton
        :label="t('form_cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            void $emit('cancel')
          }
        "
      />
      <UButton
        type="submit"
        :label="isEditing ? t('form_update') : t('form_create')"
        color="primary"
        :loading="loading"
      />
    </div>
  </UForm>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { z } from 'zod'
  import {
    distanceInputToKm,
    distanceInputValue,
    elevationInputToMeters,
    elevationInputValue
  } from '~/utils/display-units'
  import { eventTypeLabel } from '~/utils/event-labels'
  import { safeRandomUUID } from '~/utils/uuid'
  import { eventDayCount, eventLastDay } from '#shared/event-dates'
  import { NO_RACE_TYPE } from '#shared/race-types'

  const { serverError } = useServerMessage()

  const props = defineProps<{
    initialData?: any
  }>()

  const emit = defineEmits(['success', 'cancel'])

  const loading = ref(false)
  const toast = useToast()
  const { t } = useTranslate('events')
  const { getUserLocalDate } = useFormat()
  const { units, distanceUnit, elevationUnit } = useDistanceUnits()

  const state = reactive({
    title: '',
    description: '',
    date: getUserLocalDate().toISOString().split('T')[0],
    endDate: '',
    startTime: '',
    type: 'Run',
    subType: '',
    priority: 'B',
    city: '',
    country: '',
    location: '',
    websiteUrl: '',
    distance: undefined as number | undefined,
    elevation: undefined as number | undefined,
    expectedDuration: undefined as number | undefined,
    terrain: 'Rolling',
    isVirtual: false,
    isPublic: false,
    goalIds: [] as string[]
  })

  // A select option cannot have an empty value.
  const NO_PRIORITY = 'NONE'

  const isEditing = computed(() => !!props.initialData)

  // Stays the same when the athlete sends the form again, so that no second event is created.
  let newEventId = safeRandomUUID()

  /** The stored event that the fields were filled from. */
  let filledFrom: any = null

  function formValues(event: any): typeof state {
    return {
      title: event?.title || '',
      description: event?.description || '',
      // Event dates are calendar days at UTC midnight.
      date: event?.date
        ? new Date(event.date).toISOString().slice(0, 10)
        : getUserLocalDate().toISOString().split('T')[0],
      endDate: event && eventDayCount(event) > 1 ? eventLastDay(event) : '',
      startTime: event?.startTime || '',
      // A stored event may not say its sport or terrain, which only a new event assumes.
      type: event ? event.type || '' : 'Run',
      subType: event?.subType || '',
      priority: event ? event.priority || NO_PRIORITY : 'B',
      city: event?.city || '',
      country: event?.country || '',
      location: event?.location || '',
      websiteUrl: event?.websiteUrl || '',
      distance: distanceInputValue(event?.distance, units.value),
      elevation: elevationInputValue(event?.elevation, units.value),
      expectedDuration: event?.expectedDuration ?? undefined,
      terrain: event ? event.terrain || '' : 'Rolling',
      isVirtual: event?.isVirtual || false,
      isPublic: event?.isPublic || false,
      // Handle goals if they come as objects
      goalIds: event?.goals ? event.goals.map((g: any) => g.id || g) : []
    }
  }

  // Populate state when initialData changes
  watch(
    () => props.initialData,
    (newData) => {
      filledFrom = newData
      Object.assign(state, formValues(newData))
    },
    { immediate: true }
  )

  /**
   * After a refused save: takes over what changed elsewhere, but keeps every field the athlete
   * edited. Tells whether the stored event still differs from the form.
   */
  async function takeOverStoredEvent() {
    const stored = await $fetch<any, string & {}>(`/api/events/${filledFrom.id}`)
    const plain = (value: unknown) =>
      JSON.stringify(Array.isArray(value) ? [...value].sort() : (value ?? null))
    const isSame = (a: unknown, b: unknown) => plain(a) === plain(b)
    const before = formValues(filledFrom)
    const now = formValues(stored)
    const fields = Object.keys(now) as (keyof typeof state)[]
    const untouched = fields.filter((field) => isSame(state[field], before[field]))
    const merged = {
      ...state,
      ...Object.fromEntries(untouched.map((field) => [field, now[field]]))
    }

    filledFrom = stored
    Object.assign(state, merged)
    // The watcher on the type may have replaced the race type.
    await nextTick()
    state.subType = merged.subType
    return fields.some((field) => !isSame(state[field], now[field]))
  }

  // The profile may arrive after the form was filled.
  watch(units, (next, previous) => {
    // Convert what the fields hold now: the athlete may already have typed.
    state.distance = distanceInputValue(
      distanceInputToKm(state.distance, previous, filledFrom?.distance),
      next
    )
    state.elevation = elevationInputValue(
      elevationInputToMeters(state.elevation, previous, filledFrom?.elevation),
      next
    )
  })

  const schema = computed(() =>
    z.object({
      endDate: z
        .string()
        .refine((end) => !end || !state.date || end >= state.date, t.value('form_end_date_early'))
        .optional(),
      title: z.string().min(1, t.value('form_title_required')),
      date: z.string().min(1, t.value('form_date_required')),
      websiteUrl: z.string().url(t.value('form_url_invalid')).optional().or(z.literal(''))
    })
  )

  const terrainOptions = computed(() =>
    ['Flat', 'Rolling', 'Hilly', 'Mountainous', 'Technical'].map((value) => ({
      label: t.value(`terrain_${value.toLowerCase()}`),
      value
    }))
  )

  const toOption = (value: string) => ({
    label:
      value === 'Cyclotour' ? t.value('type_cyclotour_toertocht') : eventTypeLabel(t.value, value),
    value
  })

  const typeOptions = computed(() => ['Run', 'Ride', 'Swim', 'Triathlon', 'Other'].map(toOption))

  const subTypesByMainType: Record<string, string[]> = {
    Run: ['Running (5k)', 'Running (10k)', 'Half Marathon', 'Marathon', 'Ultra', 'Trail Run'],
    Ride: [
      'Road Race',
      'Criterium',
      'Time Trial',
      'Gran Fondo',
      'MTB (XC)',
      'MTB (Marathon)',
      'Gravel',
      'Cyclocross',
      'Social Ride',
      'Cyclotour'
    ],
    Swim: ['Pool Race', 'Open Water'],
    Triathlon: [
      'Triathlon (Sprint)',
      'Triathlon (Olympic)',
      'Triathlon (70.3)',
      'Triathlon (Full)',
      'Duathlon',
      'Aquathlon'
    ],
    Other: ['Other']
  }

  const subTypeOptions = computed(() => {
    const known = subTypesByMainType[state.type] || ['Other']
    const options = known.map(toOption)
    // Synced races can carry a value of their own, such as `gran_fondo`.
    return state.subType && !known.includes(state.subType)
      ? [{ label: enumLabel(state.subType), value: state.subType }, ...options]
      : options
  })

  // Watch type change to reset subType if not compatible
  watch(
    () => state.type,
    (newType) => {
      if (!newType) return
      // Only reset if not editing or if type actually changed by user interaction
      // We check if current subType is valid for new type
      const options = subTypesByMainType[newType] || []
      if (!options.includes(state.subType)) {
        state.subType = options[0] || ''
      }
    }
  )

  const priorityOptions = computed(() => [
    { label: t.value('form_priority_none'), value: NO_PRIORITY },
    { label: t.value('form_priority_a'), value: 'A' },
    { label: t.value('form_priority_b'), value: 'B' },
    { label: t.value('form_priority_c'), value: 'C' }
  ])

  const goalOptions = ref<{ label: string; value: string }[]>([])

  async function fetchGoals() {
    try {
      const response = await ($fetch as any)('/api/goals')
      const goals = Array.isArray(response) ? response : response.goals || []

      goalOptions.value = goals.map((g: any) => ({
        label: g.title,
        value: g.id
      }))
    } catch (error) {
      console.error('Error fetching goals:', error)
    }
  }

  async function onSubmit() {
    if (!state.date) return

    loading.value = true
    try {
      const [year, month, day] = state.date.split('-').map(Number)
      if (year === undefined || month === undefined || day === undefined) {
        throw new Error('Invalid date format')
      }
      const eventDate = new Date(Date.UTC(year, month - 1, day)).toISOString()

      // Left out, so that saving does not write anything where the event says nothing.
      const unlessUnknown = (field: 'type' | 'subType' | 'terrain') =>
        !state[field] && isEditing.value && !filledFrom?.[field] ? undefined : state[field]

      const payload = {
        ...state,
        type: unlessUnknown('type'),
        subType: unlessUnknown('subType'),
        terrain: unlessUnknown('terrain'),
        date: eventDate,
        endDate: state.endDate || null,
        priority: state.priority === NO_PRIORITY ? null : state.priority,
        distance: distanceInputToKm(state.distance, units.value, filledFrom?.distance),
        elevation: elevationInputToMeters(state.elevation, units.value, filledFrom?.elevation)
      }

      if (isEditing.value && props.initialData?.id) {
        await $fetch<any, string & {}>(`/api/events/${props.initialData.id}`, {
          method: 'PUT',
          body: { ...payload, updatedAt: filledFrom.updatedAt }
        })
      } else {
        await $fetch<any, string & {}>('/api/events', {
          method: 'POST',
          body: { ...payload, id: newEventId }
        })
        newEventId = safeRandomUUID()
      }
      emit('success')
    } catch (error: any) {
      if (isEditing.value && (error?.statusCode ?? error?.status) === 409) {
        const differs = await takeOverStoredEvent().catch(() => null)
        // Nothing differs when the change is this form's own, saved with an answer that got lost.
        if (differs === false) {
          emit('success')
          return
        }
        if (differs) {
          toast.add({ title: t.value('form_changed_elsewhere'), color: 'warning' })
          return
        }
      }
      console.error('Error saving event:', error)
      toast.add({
        title: t.value('form_error'),
        description: serverError(error) || t.value('form_save_failed'),
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  onMounted(() => {
    fetchGoals()
  })
</script>
