<template>
  <section>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="text-sm font-semibold text-highlighted">{{ t('race_course_title') }}</h3>
      <div v-if="course" class="flex gap-1">
        <UButton color="neutral" variant="ghost" size="sm" :loading="isReading" @click="pickFile">
          {{ t('race_course_replace') }}
        </UButton>
        <UButton color="neutral" variant="ghost" size="sm" :loading="isRemoving" @click="remove">
          {{ t('race_course_remove') }}
        </UButton>
      </div>
    </div>

    <!-- No list of file types: phones gray out GPX files, whose type they don't know. -->
    <input
      ref="fileInput"
      type="file"
      class="hidden"
      :aria-label="t('race_course_add')"
      @change="onFile"
    />

    <div v-if="!course" class="mt-1 space-y-3">
      <p class="text-sm text-muted">{{ t(`race_course_hint_${leg}`) }}</p>
      <UButton color="neutral" variant="outline" size="sm" :loading="isReading" @click="pickFile">
        {{ t('race_course_add') }}
      </UButton>
    </div>
    <p v-if="problem" role="alert" class="mt-2 text-sm text-error">{{ t(problem) }}</p>

    <template v-if="course">
      <p class="mt-1 text-sm text-muted">{{ summary }}</p>
      <svg
        class="mt-3 h-20 w-full text-primary"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        :aria-label="t('race_course_profile')"
      >
        <path :d="`${outline} L100,100 L0,100 Z`" fill="currentColor" fill-opacity="0.15" />
        <path
          :d="outline"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          vector-effect="non-scaling-stroke"
        />
      </svg>

      <p v-if="course.isOtherDistance" class="mt-2 text-sm text-muted">
        {{ t('race_course_other_distance') }}
      </p>
      <p v-else-if="!hasTimes" class="mt-2 text-sm text-muted">
        {{ t('race_course_needs_duration') }}
      </p>

      <template v-if="course.sections.length > 1">
        <table class="mt-2 w-full text-sm">
          <thead>
            <tr class="text-left text-muted">
              <th class="py-2 pr-3 font-medium">{{ t('race_plan_section') }}</th>
              <th v-if="hasTargets" class="py-2 pr-3 text-right font-medium">
                {{ t(leg === 'run' ? 'race_plan_pace' : 'race_course_power') }}
              </th>
              <th v-if="hasTimes" class="py-2 text-right font-medium">
                {{ t(leg === 'bike_leg' ? 'race_course_leg_clock' : 'race_plan_clock') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-default border-t border-default tabular-nums">
            <tr v-for="section in course.sections" :key="section.fromM">
              <td class="py-2 pr-3">
                <span class="block text-highlighted">{{ rangeLabel(section) }}</span>
                <span class="block text-muted">{{ kindLabel(section) }}</span>
              </td>
              <td v-if="hasTargets" class="py-2 pr-3 text-right text-highlighted">
                {{ targetLabel(section) }}
              </td>
              <td v-if="hasTimes" class="py-2 text-right text-muted">
                {{ formatRaceClock(section.endSec ?? 0) }}
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="hasTimes" class="mt-2 text-sm text-muted">
          {{ t(leg === 'run' ? 'race_course_note_run' : 'race_course_note_ride') }}
        </p>
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    readCourseFile,
    type CourseLeg,
    type CourseSection,
    type RaceCourse
  } from '~~/shared/race-course'
  import { convertDistance, formatElevation, formatPace } from '~/utils/metrics'
  import { formatRaceClock } from '~/utils/race-clock'

  /** The course of a race from a GPX file, with what to hold on each part of it. */
  const props = defineProps<{ eventId: string; leg: CourseLeg; course: RaceCourse | null }>()
  const emit = defineEmits<{ changed: [] }>()

  const MAX_FILE_BYTES = 50 * 1024 * 1024

  const { t } = useTranslate('events')
  const { units, distanceUnit } = useDistanceUnits()

  const fileInput = ref<HTMLInputElement | null>(null)
  const isReading = ref(false)
  const isRemoving = ref(false)
  const problem = ref<string | null>(null)

  const hasTimes = computed(() => props.course?.sections.some(({ endSec }) => endSec !== null))
  const hasTargets = computed(() =>
    props.course?.sections.some(
      ({ paceSecPerKm, watts }) => paceSecPerKm !== null || watts !== null
    )
  )

  const outline = computed(() => {
    const heights = props.course?.profile ?? []
    const low = Math.min(...heights)
    // A flat course looks flat, not like a mountain range.
    const range = Math.max(Math.max(...heights) - low, 50)
    return heights
      .map((height, i) => {
        const x = (i / (heights.length - 1)) * 100
        const y = 95 - ((height - low) / range) * 90
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`
      })
      .join(' ')
  })

  const distanceNumber = (meters: number) =>
    formatNumber(convertDistance(meters, units.value), 1, { trimZeros: true })
  const distanceLabel = (meters: number) => `${distanceNumber(meters)} ${distanceUnit.value}`

  const summary = computed(() => {
    const course = props.course
    if (!course) return ''
    return t.value('race_course_summary', {
      distance: distanceLabel(course.distanceM),
      ascent: formatElevation(course.ascentM, units.value),
      descent: formatElevation(course.descentM, units.value)
    })
  })

  const rangeLabel = ({ fromM, toM }: CourseSection) =>
    t.value('race_plan_range', { from: distanceNumber(fromM), to: distanceLabel(toM) })

  function kindLabel({ kind, grade, heightM }: CourseSection) {
    if (kind === 'flat') return t.value('race_course_flat')
    return t.value(`race_course_${kind}`, {
      percent: formatNumber(Math.abs(grade), 1, { trimZeros: true }),
      height: formatElevation(Math.abs(heightM), units.value)
    })
  }

  function targetLabel({ paceSecPerKm, watts }: CourseSection) {
    if (paceSecPerKm !== null) return formatPace(paceSecPerKm, units.value)
    if (watts === null) return t.value('race_course_roll')
    return t.value('race_course_watts', { watts: formatNumber(watts) })
  }

  const pickFile = () => fileInput.value?.click()

  async function onFile(event: Event) {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file || isReading.value) return
    problem.value = null
    isReading.value = true
    try {
      const result =
        file.size > MAX_FILE_BYTES
          ? { error: 'too_long' as const }
          : readCourseFile(await file.text())
      if (result.error) {
        problem.value = `race_course_error_${result.error}`
        return
      }
      const name = file.name.slice(0, 200)
      await $fetch(`/api/events/${props.eventId}/course`, {
        method: 'PUT',
        body: { ...result.profile, name }
      })
      emit('changed')
    } catch (error) {
      console.error('Failed to save the course:', error)
      problem.value = 'race_course_error_save'
    } finally {
      isReading.value = false
      // So that the same file can be picked again.
      input.value = ''
    }
  }

  async function remove() {
    if (isRemoving.value) return
    problem.value = null
    isRemoving.value = true
    try {
      await $fetch(`/api/events/${props.eventId}/course`, { method: 'DELETE' })
      emit('changed')
    } catch (error) {
      console.error('Failed to remove the course:', error)
      problem.value = 'race_course_error_save'
    } finally {
      isRemoving.value = false
    }
  }
</script>
