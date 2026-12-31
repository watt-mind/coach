import { ref, computed, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTranslate } from '@tolgee/vue'
import { useToast } from '#imports'
import {
  getStructuredWorkoutStepDurationSec,
  hasOnlySteps,
  scaleStructureToDuration
} from '#shared/planned-step-scaling'
import { isMovedToOtherSport } from '#shared/workout-support-matrix'
import {
  isUnchangedLegacyPublication,
  isUnusablePlanSlug,
  missingPublicationFields
} from '#shared/public-plans'
import { isStrengthRoutine, strengthSessionTss } from '#shared/strength-load'
import { NEW_WEEK_TARGETS } from '#shared/new-week-targets'
import { isRestWeek } from '#shared/rest-week'
import { missingPublicationText } from '~/utils/plan-publication'
import { getSportSettingsForActivity } from '~/utils/sportSettings'
import { openGeneratedWorkouts } from '~/utils/open-generated-workouts'
import { convertStepsToType, structureKeysDroppedBySport } from '~/utils/template-steps'
import { useUserStore } from '~/stores/user'

export type ViewMode = 'board' | 'table'
export type ChartMetric = 'tss' | 'minutes'
export type PlanItemKind = 'workout' | 'note'

/** Null for no load, which counts with an estimate; 0 is a load of its own. */
function toLoad(value: unknown) {
  return value === null || value === undefined || value === '' ? null : Number(value) || 0
}

/**
 * A session with steps can hold a 0 that stands for no load; an entered one is marked. A saved
 * session keeps its 0, but a copy of it must not make it an entered one.
 */
const isUnsetZero = (session: any) =>
  Boolean(session.structuredWorkout) &&
  Number(session.tss) === 0 &&
  !session.structuredWorkout.isLoadHandSet

const copiedLoad = (workout: any) => (workout.hasUnsetZero && !workout.tss ? null : workout.tss)

export function usePlanArchitect(planId: string) {
  const toast = useToast()
  const userStore = useUserStore()
  const { t } = useTranslate('library')
  const { serverError } = useServerMessage()
  const { t: tPlans } = useTranslate('plans')
  const { t: tWorkout } = useTranslate('workout')
  const router = useRouter()
  const { getUserLocalDate, formatDateUTC } = useFormat()
  const { source: librarySource } = useLibrarySource(`plan-architect:${planId}`)

  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const blockTypeOptions = ['BASE', 'BUILD', 'PEAK', 'RECOVERY', 'DELOAD', 'TAPER']
  const viewModeKey = `architect-view-mode:${planId}`
  const fetchAny = $fetch as any

  // API Data
  const {
    data: planResponse,
    status,
    refresh
  } = (useFetch as any)(`/api/library/plans/${planId}/architect`)

  // Initialize draftPlan synchronously if data exists (for SSR)
  const draftPlan = ref<any | null>(planResponse.value ? normalizePlan(planResponse.value) : null)
  const lastSavedSnapshot = ref(draftPlan.value ? serializePlan(draftPlan.value) : '')

  // Of the stored plan that the draft is based on, so not of a response that the draft ignored
  let baseRevision: string | undefined = planResponse.value?.revision

  /**
   * The workouts that the athlete removed, and the generated ones of removed blocks and weeks off,
   * which a question was about. The server removes no other workout from the calendar.
   */
  const removedIds = { workouts: new Set<string>(), generated: new Set<string>() }

  /**
   * By week id, the sessions that a week off took out of the draft since the last save, and the
   * order of the sessions before.
   */
  const sessionsOfWeeksOff = new Map<string, { sessions: any[]; order: string[] }>()

  function forgetRemovals() {
    removedIds.workouts.clear()
    removedIds.generated.clear()
    sessionsOfWeeksOff.clear()
  }

  /** The last save, when it failed without saying whether the plan was saved. */
  let unansweredSave: any | null = null

  const workoutTemplates = ref<any[]>([])
  const workoutTemplateStatus = ref<'idle' | 'pending' | 'success' | 'error'>('idle')
  async function refreshWorkoutTemplates() {
    if (import.meta.server) return
    workoutTemplateStatus.value = 'pending'
    try {
      workoutTemplates.value = ((await fetchAny('/api/library/workouts', {
        query: { scope: librarySource.value }
      })) || []) as any[]
      workoutTemplateStatus.value = 'success'
    } catch {
      workoutTemplates.value = []
      workoutTemplateStatus.value = 'error'
    }
  }

  watch(
    librarySource,
    () => {
      void refreshWorkoutTemplates()
    },
    { immediate: true }
  )

  // State
  const loading = computed(() => status.value === 'pending' && !draftPlan.value)
  const saving = ref(false)
  // Closed at first: open, it covers half of the plan.
  const isWorkoutDrawerOpen = ref(false)
  const dragOverDayKey = ref<string | null>(null)

  const activeWeekId = ref<string | null>(null)
  const viewMode = ref<ViewMode>('board')
  const chartMetric = ref<ChartMetric>('tss')
  const selectedChartWeekId = ref<string | null>(null)
  const collapsedBlockIds = ref<string[]>([])
  const expandedAnalyticsBlockIds = ref<string[]>([])

  // Editors UI state
  const isPlanEditorOpen = ref(false)
  /** The details as edited in the open panel; they reach the draft only when applied. */
  const planDetails = ref<any | null>(null)
  let openedDetails: any = null
  const isUtilityPanelOpen = ref(false)
  const isBlockEditorOpen = ref(false)
  const isWeekEditorOpen = ref(false)
  const isWorkoutEditorOpen = ref(false)

  // Editing items
  const editingBlock = ref<any | null>(null)
  const editingWeek = ref<any | null>(null)
  const editingWeekTarget = ref<{ blockId: string; weekId: string } | null>(null)
  const editingWorkout = ref<any | null>(null)
  const editingWorkoutTarget = ref<{
    weekId: string
    workoutId?: string
    dayIndex?: number
  } | null>(null)
  const workoutEditorMode = ref<'create' | 'edit'>('edit')
  const workoutEditorSnapshot = ref<any | null>(null)
  let skipWorkoutEditorCancel = false

  // Initialization
  if (import.meta.client) {
    const storedViewMode = sessionStorage.getItem(viewModeKey)
    if (storedViewMode === 'board' || storedViewMode === 'table') {
      viewMode.value = storedViewMode as ViewMode
    }
  }

  watch(
    viewMode,
    (newValue) => {
      if (import.meta.client) {
        sessionStorage.setItem(viewModeKey, newValue)
      }
    },
    { flush: 'post' }
  )

  // Keep draftPlan in sync with planResponse refresh
  watch(
    planResponse,
    (value) => {
      // A failed refresh empties the response; keep the draft and its unsaved edits
      if (!value) return
      // Adopt server data unless it would overwrite unsaved edits
      if (!draftPlan.value || serializePlan(draftPlan.value) === lastSavedSnapshot.value) {
        const normalized = normalizePlan(value)
        draftPlan.value = normalized
        lastSavedSnapshot.value = serializePlan(normalized)
        baseRevision = value.revision
        unansweredSave = null
        forgetRemovals()
      }
    },
    { immediate: true }
  )

  watch(
    [isPlanEditorOpen, draftPlan],
    () => {
      if (!isPlanEditorOpen.value) {
        planDetails.value = null
      } else if (!planDetails.value && draftPlan.value) {
        openedDetails = detailsOf(draftPlan.value)
        planDetails.value = clonePlain(openedDetails)
      }
    },
    { flush: 'sync', immediate: true }
  )

  // Computed
  const sortedBlocks = computed(() => {
    if (!draftPlan.value?.blocks) return []
    return [...draftPlan.value.blocks].sort((a, b) => a.order - b.order)
  })

  const totalWeeks = computed(() =>
    sortedBlocks.value.reduce((sum: number, block: any) => sum + (block.weeks?.length || 0), 0)
  )

  const totalWorkouts = computed(() =>
    sortedBlocks.value.reduce(
      (sum: number, block: any) =>
        sum +
        orderedWeeks(block).reduce(
          (weekSum: number, week: any) => weekSum + (week.workouts?.length || 0),
          0
        ),
      0
    )
  )

  const totalTargetMinutes = computed(() =>
    sortedBlocks.value.reduce(
      (sum: number, block: any) =>
        sum +
        orderedWeeks(block).reduce(
          (weekSum: number, week: any) => weekSum + (Number(week.volumeTargetMinutes) || 0),
          0
        ),
      0
    )
  )

  const totalTargetTss = computed(() =>
    sortedBlocks.value.reduce(
      (sum: number, block: any) =>
        sum +
        orderedWeeks(block).reduce(
          (weekSum: number, week: any) => weekSum + (Number(week.tssTarget) || 0),
          0
        ),
      0
    )
  )

  const hasUnsavedChanges = computed(() => {
    if (!draftPlan.value) return false
    return serializePlan(draftPlan.value) !== lastSavedSnapshot.value
  })

  const orderedPlanWeeks = computed(() =>
    sortedBlocks.value.flatMap((block: any) => orderedWeeks(block))
  )

  // Logic Helpers
  // structuredClone rejects reactive proxies, which can sit at any depth of the draft
  function clonePlain(value: any) {
    return JSON.parse(JSON.stringify(value))
  }

  /** The plan without its blocks, which the panel does not edit. */
  function detailsOf(plan: any) {
    const { blocks: _blocks, ...details } = plan
    return clonePlain(details)
  }

  function normalizePlan(plan: any) {
    const raw = toRaw(plan)
    return {
      ...structuredClone(raw),

      coachNotes: plan.coachNotes || '',
      athleteNotes: plan.athleteNotes || '',
      strategy: plan.strategy || 'LINEAR',
      recoveryRhythm: plan.recoveryRhythm || 4,
      visibility: plan.visibility || 'PRIVATE',
      accessState: plan.accessState || 'PRIVATE',
      primarySport: plan.primarySport || '',
      sportSubtype: plan.sportSubtype || '',
      skillLevel: plan.skillLevel || '',
      planLanguage: plan.planLanguage || '',
      daysPerWeek: plan.daysPerWeek || null,
      weeklyVolumeBand: plan.weeklyVolumeBand || '',
      goalLabel: plan.goalLabel || '',
      equipmentTags: Array.isArray(plan.equipmentTags) ? plan.equipmentTags.join(', ') : '',
      publicHeadline: plan.publicHeadline || '',
      publicDescription: plan.publicDescription || '',
      methodology: plan.methodology || '',
      whoItsFor: plan.whoItsFor || '',
      faq: plan.faq || '',
      extraContent: plan.extraContent || '',
      sampleWeekIds: Array.isArray(plan.sampleWeeks)
        ? plan.sampleWeeks.map((entry: any) => entry.weekId)
        : [],
      blocks: (plan.blocks || []).map((block: any, blockIndex: number) => ({
        ...block,
        name: block.name || `Block ${blockIndex + 1}`,
        type: block.type || 'BUILD',
        primaryFocus: block.primaryFocus || 'AEROBIC_ENDURANCE',
        durationWeeks: block.durationWeeks || block.weeks?.length || 0,
        order: block.order || blockIndex + 1,
        weeks: (block.weeks || []).map((week: any, weekIndex: number) => ({
          ...week,
          weekNumber: week.weekNumber || weekIndex + 1,
          volumeTargetMinutes: week.volumeTargetMinutes || 0,
          tssTarget: week.tssTarget || 0,
          focus: week.focus || null,
          workouts: (week.workouts || []).map((workout: any) => ({
            ...workout,
            title: workout.title || tPlans.value('architect_default_untitled'),
            description: workout.description || '',
            type: workout.type || 'Workout',
            durationSec: workout.durationSec || 0,
            tss: toLoad(workout.tss),
            hasUnsetZero: toLoad(workout.tss) === 0 && isUnsetZero(workout),
            category: workout.category || 'Workout'
          }))
        }))
      }))
    }
  }

  function serializePlan(plan: any) {
    return JSON.stringify({
      architect: buildArchitectPayload(plan),
      publication: buildPublicationPayload(plan)
    })
  }

  function buildArchitectPayload(plan: any) {
    return {
      // A 0 in this payload is an entered load; a missing one is null
      sendsNullLoads: true,
      name: plan.name,
      description: plan.description,
      coachNotes: plan.coachNotes,
      athleteNotes: plan.athleteNotes,
      difficulty: Number(plan.difficulty) || 1,
      strategy: plan.strategy,
      recoveryRhythm: Number(plan.recoveryRhythm) || 4,
      isPublic: Boolean(plan.isPublic),
      blocks: sortedPayloadBlocks(plan.blocks || [])
    }
  }

  function buildPublicationPayload(plan: any) {
    const equipmentTags =
      typeof plan.equipmentTags === 'string'
        ? plan.equipmentTags
            .split(',')
            .map((tag: string) => tag.trim())
            .filter(Boolean)
        : Array.isArray(plan.equipmentTags)
          ? plan.equipmentTags
          : []

    return {
      visibility: plan.visibility,
      teamId: plan.visibility === 'TEAM' ? (plan.teamId ?? null) : null,
      accessState: plan.accessState,
      slug: plan.slug || null,
      primarySport: plan.primarySport || null,
      sportSubtype: plan.sportSubtype || null,
      skillLevel: plan.skillLevel || null,
      planLanguage: plan.planLanguage || null,
      daysPerWeek: plan.daysPerWeek ? Number(plan.daysPerWeek) : null,
      weeklyVolumeBand: plan.weeklyVolumeBand || null,
      goalLabel: plan.goalLabel || null,
      equipmentTags,
      publicHeadline: plan.publicHeadline || null,
      publicDescription: plan.publicDescription || null,
      methodology: plan.methodology || null,
      whoItsFor: plan.whoItsFor || null,
      faq: plan.faq || null,
      extraContent: plan.extraContent || null,
      sampleWeekIds: Array.isArray(plan.sampleWeekIds) ? plan.sampleWeekIds : []
    }
  }

  function sortedPayloadBlocks(blocks: any[]) {
    return [...blocks]
      .sort((a, b) => a.order - b.order)
      .map((block, blockIndex) => ({
        id: block.id,
        name: block.name,
        type: block.type,
        primaryFocus: block.primaryFocus || 'AEROBIC_ENDURANCE',
        durationWeeks: orderedWeeks(block).length,
        order: blockIndex + 1,
        weeks: orderedWeeks(block).map((week: any, weekIndex: number) => ({
          id: week.id,
          weekNumber: weekIndex + 1,
          volumeTargetMinutes: Number(week.volumeTargetMinutes) || 0,
          tssTarget: Number(week.tssTarget) || 0,
          focus: week.focus || null,
          workouts: orderedWorkouts(week).map((workout: any) => ({
            id: workout.id,
            dayIndex: workout.dayIndex,
            weekIndex: weekIndex + 1,
            title: workout.title,
            description: workout.description || null,
            type: workout.type || null,
            durationSec: Number(workout.durationSec) || 0,
            tss: toLoad(workout.tss),
            category: workout.category || null,
            distanceMeters: workout.distanceMeters ?? null,
            workIntensity: workout.workIntensity ?? null,
            structuredWorkout: workout.structuredWorkout || null,
            startTime: workout.startTime || null,
            fuelingStrategy: workout.fuelingStrategy || null,
            libraryTemplateId: workout.libraryTemplateId
          })),
          // Last, where `applyAdjustedWeeks` adds it to a new week: snapshots are compared as text
          isRecovery: week.isRecovery
        }))
      }))
  }

  function orderedWeeks(block: any) {
    return [...(block.weeks || [])].sort((a, b) => a.weekNumber - b.weekNumber)
  }

  function orderedWorkouts(week: any) {
    return [...(week.workouts || [])].sort((a, b) => a.dayIndex - b.dayIndex)
  }

  function renumberPlan() {
    if (!draftPlan.value) return
    let globalWeek = 1
    draftPlan.value.blocks
      .sort((a: any, b: any) => a.order - b.order)
      .forEach((block: any, blockIndex: number) => {
        block.order = blockIndex + 1
        block.weeks
          .sort((a: any, b: any) => a.weekNumber - b.weekNumber)
          .forEach((week: any) => {
            week.weekNumber = globalWeek
            week.workouts = (week.workouts || []).map((workout: any) => ({
              ...workout,
              weekIndex: globalWeek
            }))
            globalWeek += 1
          })
        block.durationWeeks = block.weeks.length
      })
  }

  // The counter keeps IDs apart when several items are created in the same millisecond
  let tempIdCount = 0
  function tempId(kind: 'block' | 'week' | 'workout') {
    return `temp-${kind}-${Date.now()}-${++tempIdCount}`
  }

  // CRUD Operations
  function addBlock() {
    if (!draftPlan.value) return
    const nextOrder = draftPlan.value.blocks.length + 1
    draftPlan.value.blocks.push({
      id: tempId('block'),
      name: tPlans.value('architect_default_block', { number: nextOrder }),
      type: 'BUILD',
      primaryFocus: 'AEROBIC_ENDURANCE',
      durationWeeks: 4,
      order: nextOrder,
      weeks: Array.from({ length: 4 }, (_, index) => ({
        id: tempId('week'),
        weekNumber: totalWeeks.value + index + 1,
        ...NEW_WEEK_TARGETS,
        focus: `Week ${index + 1} focus`,
        workouts: []
      }))
    })
    renumberPlan()
    toast.add({ title: t.value('architect_draft_block_added'), color: 'success' })
  }

  /** The block that waits for a confirmation, as its open sessions leave the calendar on save. */
  const blockToRemove = ref<any | null>(null)

  /** The sessions that saving without these weeks takes off the calendar. */
  function workoutsLostWith(weeks: any[]): any[] {
    if (draftPlan.value?.isTemplate !== false) return []
    return openGeneratedWorkouts(weeks, getUserLocalDate()).filter(
      ({ id, externalId }) =>
        !id.startsWith('temp-') && !String(externalId).startsWith(`tmpl_${planId}_`)
    )
  }

  function requestBlockRemoval(blockId: string) {
    const block = findBlock(blockId)
    if (!block) return
    if (workoutsLostWith(block.weeks).length) blockToRemove.value = block
    else removeBlock(blockId)
  }

  function confirmBlockRemoval() {
    const block = blockToRemove.value
    if (block) {
      for (const { id } of workoutsLostWith(block.weeks)) removedIds.generated.add(id)
      removeBlock(block.id)
    }
    blockToRemove.value = null
  }

  function removeBlock(blockId: string) {
    if (!draftPlan.value) return
    draftPlan.value.blocks = draftPlan.value.blocks.filter((block: any) => block.id !== blockId)
    renumberPlan()
    toast.add({ title: t.value('architect_draft_block_removed'), color: 'info' })
  }

  function openBlockEditor(block: any) {
    editingBlock.value = { ...block }
    isBlockEditorOpen.value = true
  }

  function applyBlockEditor() {
    if (!draftPlan.value || !editingBlock.value) return
    const block = draftPlan.value.blocks.find((entry: any) => entry.id === editingBlock.value.id)
    if (!block) return
    Object.assign(block, editingBlock.value)
    isBlockEditorOpen.value = false
    editingBlock.value = null
    toast.add({ title: t.value('architect_draft_block_updated'), color: 'success' })
  }

  function openWeekEditor(blockId: string, week: any) {
    editingWeekTarget.value = { blockId, weekId: week.id }
    editingWeek.value = { ...week }
    isWeekEditorOpen.value = true
  }

  function applyWeekEditor() {
    if (!draftPlan.value || !editingWeek.value || !editingWeekTarget.value) return
    const block = draftPlan.value.blocks.find(
      (entry: any) => entry.id === editingWeekTarget.value?.blockId
    )
    const week = block?.weeks.find((entry: any) => entry.id === editingWeekTarget.value?.weekId)
    if (!week) return
    const { focus } = editingWeek.value
    setWeekTargets(week, editingWeek.value, () => closeWeekEditor(week, focus))
  }

  function closeWeekEditor(week: any, focus: unknown) {
    week.focus = focus || null
    isWeekEditorOpen.value = false
    editingWeek.value = null
    editingWeekTarget.value = null
    toast.add({ title: t.value('architect_draft_week_updated'), color: 'success' })
  }

  /** The week off that waits for a confirmation, as its open sessions leave the calendar on save. */
  const weekToTurnOff = ref<{ week: any; apply: () => void } | null>(null)

  /** The sessions that a week off removes, see `saveWeekOff` on the server. Skipped ones stay. */
  const workoutsOfWeekOff = (week: any) =>
    workoutsLostWith([week]).filter((workout) => workout.completionStatus !== 'SKIPPED')

  function cancelWeekOff() {
    weekToTurnOff.value = null
    // New rows for the table, whose field still holds the 0.
    if (draftPlan.value) draftPlan.value.blocks = [...draftPlan.value.blocks]
  }

  function confirmWeekOff() {
    const { week, apply } = weekToTurnOff.value ?? {}
    weekToTurnOff.value = null
    if (!week) return
    const ids = new Set(workoutsOfWeekOff(week).map(({ id }) => id))
    for (const id of ids) removedIds.generated.add(id)
    sessionsOfWeeksOff.set(week.id, {
      sessions: week.workouts.filter(({ id }: any) => ids.has(id)),
      order: week.workouts.map(({ id }: any) => id)
    })
    week.workouts = week.workouts.filter(({ id }: any) => !ids.has(id))
    apply!()
  }

  /** Undoes the removals of a week off that is trained after all. */
  function restoreSessions(week: any) {
    const { sessions, order } = sessionsOfWeeksOff.get(week.id) ?? { sessions: [], order: [] }
    if (!sessions.length) return
    sessionsOfWeeksOff.delete(week.id)
    for (const { id } of sessions) removedIds.generated.delete(id)
    const position = ({ id }: any) => (order.includes(id) ? order.indexOf(id) : order.length)
    week.workouts = [
      ...week.workouts,
      ...sessions.map((session) => ({ ...session, weekIndex: week.weekNumber }))
    ].sort((a, b) => position(a) - position(b))
  }

  /** `done` runs once the targets are set, so not before a question about a week off is confirmed. */
  function setWeekTargets(
    week: any,
    targets: { volumeTargetMinutes?: unknown; tssTarget?: unknown },
    done?: () => void
  ) {
    const volumeTargetMinutes = Number(targets.volumeTargetMinutes) || 0
    const tssTarget = Number(targets.tssTarget) || 0
    // Hours lowered to 0 make a week off, which carries no load either. A week can also be planned
    // by its load alone, so a TSS target entered along with 0 hours stays.
    const isTurnedOff =
      !volumeTargetMinutes && week.volumeTargetMinutes > 0 && tssTarget === week.tssTarget
    const changed = { volumeTargetMinutes, tssTarget: isTurnedOff ? 0 : tssTarget }
    const apply = () => {
      Object.assign(week, changed)
      if (!isRestWeek(week)) restoreSessions(week)
      done?.()
    }
    if (isRestWeek(changed) && !isRestWeek(week) && workoutsOfWeekOff(week).length) {
      weekToTurnOff.value = { week, apply }
    } else apply()
  }

  /** One target of a week, as typed into the table. */
  function updateWeekTarget(weekId: string, field: string, value: unknown) {
    const week = findWeek(weekId)
    if (week) setWeekTargets(week, { ...week, [field]: value })
  }

  function addWeekToBlock(blockId: string) {
    if (!draftPlan.value) return
    const block = draftPlan.value.blocks.find((entry: any) => entry.id === blockId)
    if (!block) return
    const nextWeekNum = block.weeks.length + 1
    // weekNumber is plan-wide after renumberPlan, so sort after the block's last week
    const sortKey = Math.max(0, ...block.weeks.map((week: any) => week.weekNumber)) + 1
    block.weeks.push({
      id: tempId('week'),
      weekNumber: sortKey,
      ...NEW_WEEK_TARGETS,
      focus: `Week ${nextWeekNum} focus`,
      workouts: []
    })
    renumberPlan()
    toast.add({ title: t.value('architect_draft_week_added'), color: 'success' })
  }

  /** A week of an active plan that has begun keeps its place, as on the server. */
  function hasWeekBegun(week: any) {
    if (draftPlan.value?.isTemplate !== false || !week.startDate) return false
    const start = String(week.startDate).slice(0, 10)
    const today = getUserLocalDate().toISOString().slice(0, 10)
    return start < today || (start === today && week.workouts?.some((w: any) => w.completed))
  }

  function duplicateWeek(blockId: string, weekId: string) {
    if (!draftPlan.value) return
    const source = draftPlan.value.blocks
      .find((entry: any) => entry.id === blockId)
      ?.weeks.find((entry: any) => entry.id === weekId)
    if (!source) return
    // The copy is still to be trained, so it comes after the weeks that have begun.
    const previous = orderedPlanWeeks.value.findLast(
      (week: any) => week.id === weekId || hasWeekBegun(week)
    )
    const block = draftPlan.value.blocks.find((entry: any) =>
      entry.weeks.some((week: any) => week.id === previous.id)
    )
    const { startDate: _startDate, endDate: _endDate, ...clone } = clonePlain(source)
    clone.id = tempId('week')
    clone.weekNumber = previous.weekNumber + 1
    clone.focus = source.focus
      ? tPlans.value('architect_default_copy', { name: source.focus })
      : tPlans.value('architect_default_week_copy')
    clone.workouts = (clone.workouts || []).map((workout: any) => ({
      ...workout,
      id: tempId('workout'),
      tss: copiedLoad(workout),
      hasUnsetZero: false,
      completed: false,
      completionStatus: 'PENDING',
      weekIndex: clone.weekNumber,
      // A copy within the plan is not another use of the library session
      libraryTemplateId: undefined
    }))
    const previousIndex = block.weeks.findIndex((entry: any) => entry.id === previous.id)
    block.weeks.splice(previousIndex + 1, 0, clone)
    renumberPlan()
    toast.add({ title: t.value('architect_draft_week_duplicated'), color: 'success' })
  }

  function createPlanItem(week: any, dayIndex: number, kind: PlanItemKind, source: any = {}) {
    const isNote = kind === 'note'
    const hasTss = toLoad(source.tss) !== null && !isUnsetZero(source)
    const item = {
      id: tempId('workout'),
      dayIndex,
      weekIndex: week.weekNumber,
      title:
        source.title ||
        tPlans.value(isNote ? 'architect_default_note' : 'architect_default_workout'),
      description: source.description || '',
      type: source.type || (isNote ? 'Note' : 'Workout'),
      durationSec: isNote ? 0 : Number(source.durationSec ?? 1800) || 0,
      // Without a TSS of its own, a structured session is estimated from its steps on save.
      tss: isNote ? 0 : hasTss ? Number(source.tss) || 0 : source.structuredWorkout ? null : 20,
      category: source.category || (isNote ? 'Note' : 'Workout'),
      workIntensity: isNote ? null : source.workIntensity,
      structuredWorkout: isNote ? null : clonePlain(source.structuredWorkout ?? null),
      // Only library sessions have an id here; the server counts their use on save
      libraryTemplateId: source.id as string | undefined
    }
    week.workouts.push(item)
    return item
  }

  function addWorkout(weekId: string, dayIndex: number) {
    const week = findWeek(weekId)
    if (!week) return null
    const workout = createPlanItem(week, dayIndex, 'workout')
    toast.add({ title: t.value('architect_draft_workout_added'), color: 'success' })
    return workout
  }

  function beginWorkoutDraft(weekId: string, dayIndex: number, kind: PlanItemKind = 'workout') {
    const week = findWeek(weekId)
    if (!week) return

    workoutEditorMode.value = 'create'
    workoutEditorSnapshot.value = null
    editingWorkoutTarget.value = { weekId, dayIndex }
    editingWorkout.value = {
      title: tPlans.value(kind === 'note' ? 'architect_default_note' : 'architect_default_workout'),
      description: '',
      type: kind === 'note' ? 'Note' : 'Workout',
      durationMinutes: kind === 'note' ? 0 : 30,
      tss: kind === 'note' ? 0 : 20,
      category: kind === 'note' ? 'Note' : 'Workout'
    }
    isWorkoutEditorOpen.value = true
  }

  function addNote(weekId: string, dayIndex: number) {
    const week = findWeek(weekId)
    if (!week) return null
    const note = createPlanItem(week, dayIndex, 'note')
    toast.add({ title: t.value('architect_draft_note_added'), color: 'success' })
    return note
  }

  function addWorkoutFromTemplate(weekId: string, dayIndex: number, template: any) {
    const week = findWeek(weekId)
    if (!week) return null
    const kind: PlanItemKind =
      template.category === 'Note' || template.type === 'Note' ? 'note' : 'workout'
    const item = createPlanItem(week, dayIndex, kind, template)
    toast.add({
      title: t.value(
        kind === 'note'
          ? 'architect_draft_note_from_library'
          : 'architect_draft_workout_from_library'
      ),
      color: 'success'
    })
    return item
  }

  function removeWorkout(weekId: string, workoutId: string) {
    const week = findWeek(weekId)
    if (!week) return
    week.workouts = week.workouts.filter((workout: any) => workout.id !== workoutId)
    removedIds.workouts.add(workoutId)
    toast.add({ title: t.value('architect_draft_workout_removed'), color: 'info' })
  }

  function moveWorkout(
    fromWeekId: string,
    workoutId: string,
    toWeekId: string,
    toDayIndex: number
  ) {
    const fromWeek = findWeek(fromWeekId)
    const toWeek = findWeek(toWeekId)
    if (!fromWeek || !toWeek) return
    const workoutIndex = fromWeek.workouts.findIndex((w: any) => w.id === workoutId)
    if (workoutIndex === -1) return
    const [workout] = fromWeek.workouts.splice(workoutIndex, 1)
    workout.dayIndex = toDayIndex
    toWeek.workouts.push(workout)
  }

  function openWorkoutEditor(weekId: string, _dayIndex: number, workout: any) {
    workoutEditorMode.value = 'edit'
    workoutEditorSnapshot.value = clonePlain(workout)
    editingWorkoutTarget.value = { weekId, workoutId: workout.id }
    editingWorkout.value = {
      ...workout,
      description: workout.description || '',
      durationMinutes: Math.round((workout.durationSec || 0) / 60)
    }
    isWorkoutEditorOpen.value = true
  }

  function resetWorkoutEditorState() {
    editingWorkout.value = null
    editingWorkoutTarget.value = null
    workoutEditorSnapshot.value = null
    workoutEditorMode.value = 'edit'
  }

  function cancelWorkoutEditor() {
    if (
      workoutEditorMode.value === 'edit' &&
      workoutEditorSnapshot.value &&
      editingWorkoutTarget.value?.workoutId
    ) {
      const week = findWeek(editingWorkoutTarget.value.weekId)
      const workout = week?.workouts.find(
        (entry: any) => entry.id === editingWorkoutTarget.value?.workoutId
      )
      if (workout) {
        Object.assign(workout, workoutEditorSnapshot.value)
      }
    }

    resetWorkoutEditorState()
  }

  function closeWorkoutEditor() {
    skipWorkoutEditorCancel = true
    isWorkoutEditorOpen.value = false
    resetWorkoutEditorState()
    skipWorkoutEditorCancel = false
  }

  watch(isWorkoutEditorOpen, (open, wasOpen) => {
    if (wasOpen && !open && !skipWorkoutEditorCancel) {
      cancelWorkoutEditor()
    }
  })

  function droppedByTypeChange(original: any, edited: any) {
    if (!edited.type || edited.type === original.type) return []
    return structureKeysDroppedBySport(original.structuredWorkout, original.type, edited.type)
  }

  /** The thresholds that targets of an own plan refer to. A coach's plan has nobody's. */
  function thresholdsFor(type: string) {
    const profile = userStore.profile
    if (!profile || planResponse.value?.userId !== profile.id) return undefined
    return getSportSettingsForActivity(profile.sportSettings || [], type)
  }

  /** The steps fitted to another sport, and their duration where distances had to become times. */
  function toSport(structure: any, from: string, to: string) {
    const converted = clonePlain(structure)
    convertStepsToType(converted.steps, from, to, thresholdsFor(to), thresholdsFor(from))
    const hasDistance = (steps: any[]): boolean =>
      steps.some((step) => (step.steps?.length ? hasDistance(step.steps) : step.distance > 0))
    // Between two kinds of ride the distances stay as they are
    const retimed = hasDistance(structure.steps) && !hasDistance(converted.steps)
    return {
      structure: converted,
      durationSec: retimed ? getStructuredWorkoutStepDurationSec(converted) || null : null
    }
  }

  /** Duration, load and steps of a workout after its edit: another duration changes all three. */
  function editedSession(original: any, edited: any) {
    if (edited.category === 'Note' || edited.type === 'Note') {
      return { durationSec: 0, tss: 0, structuredWorkout: null }
    }
    const oldDurationSec = original.durationSec || 0
    const session = {
      durationSec: oldDurationSec,
      tss: toLoad(edited.tss),
      structuredWorkout: original.structuredWorkout ?? null
    }
    const dropped = droppedByTypeChange(original, edited)
    if (dropped.length) {
      const rest = clonePlain(session.structuredWorkout)
      for (const key of dropped) Reflect.deleteProperty(rest, key)
      const hasContent = ['steps', 'blocks', 'exercises'].some((key) => rest[key]?.length)
      session.structuredWorkout = hasContent ? rest : null
    }
    if (edited.type && edited.type !== original.type && session.structuredWorkout?.steps?.length) {
      const { structure, durationSec } = toSport(
        session.structuredWorkout,
        original.type,
        edited.type
      )
      session.structuredWorkout = structure
      session.durationSec = durationSec ?? session.durationSec
    }
    // The steps last this long before the minutes are applied
    const stepsDurationSec = session.durationSec
    const minutes = Number(edited.durationMinutes) || 0
    // The field shows whole minutes, so seconds stay until the minutes are changed.
    if (minutes === Math.round(oldDurationSec / 60)) return session
    session.durationSec = minutes * 60
    if (!session.durationSec) return session
    // A load entered in the same edit counts as it is.
    const isLoadKept = session.tss === toLoad(original.tss)
    if (
      isLoadKept &&
      session.tss &&
      isStrengthRoutine(session.structuredWorkout) &&
      session.tss === strengthSessionTss(oldDurationSec)
    ) {
      session.tss = strengthSessionTss(session.durationSec)
    }
    if (!hasOnlySteps(session.structuredWorkout)) return session

    const steps = clonePlain(session.structuredWorkout)
    const fromSec = stepsDurationSec || getStructuredWorkoutStepDurationSec(steps)
    session.structuredWorkout =
      scaleStructureToDuration(
        steps,
        stepsDurationSec,
        session.durationSec,
        edited.type || original.type
      ) ?? steps
    if (fromSec && session.tss && isLoadKept) {
      session.tss = Math.max(1, Math.round((session.tss * session.durationSec) / fromSec))
    }
    return session
  }

  function applyWorkoutEditor() {
    if (!editingWorkout.value || !editingWorkoutTarget.value) return

    if (workoutEditorMode.value === 'create') {
      const week = findWeek(editingWorkoutTarget.value.weekId)
      if (!week || editingWorkoutTarget.value.dayIndex === undefined) return

      const isNote =
        editingWorkout.value.category === 'Note' || editingWorkout.value.type === 'Note'
      const kind: PlanItemKind = isNote ? 'note' : 'workout'
      createPlanItem(week, editingWorkoutTarget.value.dayIndex, kind, {
        title: editingWorkout.value.title,
        description: editingWorkout.value.description || '',
        type: editingWorkout.value.type,
        category: editingWorkout.value.category,
        durationSec: isNote ? 0 : (Number(editingWorkout.value.durationMinutes) || 0) * 60,
        tss: isNote ? 0 : editingWorkout.value.tss
      })
      closeWorkoutEditor()
      toast.add({
        title: t.value(isNote ? 'architect_draft_note_added' : 'architect_draft_workout_added'),
        color: 'success'
      })
      return
    }

    const week = findWeek(editingWorkoutTarget.value.weekId)
    const workout = week?.workouts.find(
      (entry: any) => entry.id === editingWorkoutTarget.value?.workoutId
    )
    if (!workout) return
    const isNoteEdit =
      editingWorkout.value.category === 'Note' || editingWorkout.value.type === 'Note'
    if (
      !isNoteEdit &&
      droppedByTypeChange(workout, editingWorkout.value).length &&
      !window.confirm(tWorkout.value('template_confirm_drop_structure'))
    ) {
      return
    }
    const session = editedSession(workout, editingWorkout.value)
    if (isMovedToOtherSport(workout.type, editingWorkout.value.type)) {
      workout.distanceMeters = null
      workout.workIntensity = null
    } else if (
      session.structuredWorkout &&
      session.durationSec !== (Number(workout.durationSec) || 0)
    ) {
      // The steps were scaled, so the server works their distance out again
      workout.distanceMeters = null
    }
    workout.title = editingWorkout.value.title || tPlans.value('architect_default_untitled')
    workout.description = editingWorkout.value.description || ''
    workout.type = editingWorkout.value.type || 'Workout'
    workout.category = editingWorkout.value.category || 'Workout'
    const isNote =
      workout.category === 'Note' ||
      workout.type === 'Note' ||
      editingWorkout.value.category === 'Note' ||
      editingWorkout.value.type === 'Note'
    Object.assign(workout, session)
    closeWorkoutEditor()
    toast.add({
      title: t.value(isNote ? 'architect_draft_note_updated' : 'architect_draft_workout_updated'),
      color: 'success'
    })
  }

  /** Workouts on their way to the library, so that a second click does not add them again. */
  const copyingWorkoutIds = ref<string[]>([])

  const saveLibraryCopy = createRepeatable()

  async function saveToLibrary(workout: any, messages: { saved: string; failed: string }) {
    const { id } = workout
    if (copyingWorkoutIds.value.includes(id)) return
    copyingWorkoutIds.value.push(id)
    try {
      const template = {
        title: workout.title,
        description: workout.description || undefined,
        type: workout.type,
        category: workout.category,
        durationSec: workout.durationSec,
        tss: copiedLoad(workout) ?? undefined,
        structuredWorkout: workout.structuredWorkout || null
      }
      await saveLibraryCopy(JSON.stringify([id, template]), (creationId) =>
        fetchAny('/api/library/workouts', {
          method: 'POST',
          body: { ...template, creationId }
        })
      )
      await refreshWorkoutTemplates()
      toast.add({ title: t.value(messages.saved), color: 'success' })
    } catch {
      toast.add({ title: t.value(messages.failed), color: 'error' })
    } finally {
      copyingWorkoutIds.value = copyingWorkoutIds.value.filter((entry) => entry !== id)
    }
  }

  function copyWorkoutToLibrary(workout: any) {
    return saveToLibrary(workout, {
      saved: 'architect_toast_copied',
      failed: 'architect_toast_copy_failed'
    })
  }

  async function saveEditingWorkoutToLibrary() {
    if (!editingWorkout.value) return
    const original = workoutEditorSnapshot.value ?? editingWorkout.value
    await saveToLibrary(
      { ...editingWorkout.value, ...editedSession(original, editingWorkout.value) },
      { saved: 'architect_toast_saved', failed: 'architect_toast_save_failed' }
    )
  }

  function findWeek(weekId: string) {
    for (const block of draftPlan.value?.blocks || []) {
      const week = block.weeks.find((entry: any) => entry.id === weekId)
      if (week) return week
    }
    return null
  }

  function findBlock(blockId: string) {
    return draftPlan.value?.blocks.find((b: any) => b.id === blockId)
  }

  // Swap temp IDs for database IDs everywhere the editor and the sent payload hold them
  function applyPersistedIds(idMap: Record<string, string>, sent: any) {
    const persisted = (id: string) => idMap[id] ?? id
    const remap = (target: any, ...keys: string[]) => {
      for (const key of keys) {
        if (target?.[key]) target[key] = persisted(target[key])
      }
    }

    for (const plan of [draftPlan.value, sent.architect]) {
      for (const block of plan?.blocks || []) {
        remap(block, 'id')
        for (const week of block.weeks || []) {
          remap(week, 'id')
          for (const workout of week.workouts || []) remap(workout, 'id')
        }
      }
    }
    for (const plan of [draftPlan.value, planDetails.value, sent.publication]) {
      if (plan?.sampleWeekIds) plan.sampleWeekIds = plan.sampleWeekIds.map(persisted)
    }

    for (const ids of Object.values(removedIds)) {
      for (const id of [...ids]) ids.add(persisted(id))
    }
    for (const [id, off] of [...sessionsOfWeeksOff]) sessionsOfWeeksOff.set(persisted(id), off)
    remap(blockToRemove.value, 'id')
    remap(activeWeekId, 'value')
    remap(selectedChartWeekId, 'value')
    collapsedBlockIds.value = collapsedBlockIds.value.map(persisted)
    expandedAnalyticsBlockIds.value = expandedAnalyticsBlockIds.value.map(persisted)
    remap(editingBlock.value, 'id')
    remap(editingWeek.value, 'id')
    remap(editingWeekTarget.value, 'blockId', 'weekId')
    remap(editingWorkout.value, 'id')
    remap(editingWorkoutTarget.value, 'weekId', 'workoutId')
    remap(workoutEditorSnapshot.value, 'id')
  }

  /** Takes over what the save made of its weeks, or the next one would write the old targets back. */
  function applyAdjustedWeeks(adjustedWeeks: Record<string, any>, sent: any) {
    const weeksOf = (plan: any): any[] => (plan?.blocks || []).flatMap((block: any) => block.weeks)
    for (const sentWeek of weeksOf(sent.architect)) {
      const adjusted = adjustedWeeks[sentWeek.id]
      if (!adjusted) continue
      const { isRecovery, ...targets } = adjusted
      const week = findWeek(sentWeek.id)
      const isUntouched =
        week?.volumeTargetMinutes === sentWeek.volumeTargetMinutes &&
        week?.tssTarget === sentWeek.tssTarget
      if (week) Object.assign(week, { isRecovery }, isUntouched && targets)
      Object.assign(sentWeek, adjusted)
    }
  }

  /**
   * The saved removals cannot be cancelled any more. A session restored while the save was under
   * way is off the calendar by now, so the next save adds it as a new one.
   */
  function settleRemovals(ids: string[]) {
    const removed = new Set(ids)
    for (const [weekId, { sessions, order }] of [...sessionsOfWeeksOff]) {
      const left = sessions.filter(({ id }) => !removed.has(id))
      if (left.length) sessionsOfWeeksOff.set(weekId, { sessions: left, order })
      else sessionsOfWeeksOff.delete(weekId)
    }
    for (const week of orderedPlanWeeks.value) {
      for (const workout of week.workouts) {
        if (!removed.has(workout.id)) continue
        Object.assign(workout, {
          id: tempId('workout'),
          tss: copiedLoad(workout),
          hasUnsetZero: false
        })
      }
    }
  }

  const showPublicationErrors = ref(false)

  /** What keeps the publishing settings from being saved, or undefined. Marks the fields. */
  function publicationProblem(publication = buildPublicationPayload(draftPlan.value)) {
    const saved = JSON.parse(lastSavedSnapshot.value).publication
    let problem: string | undefined
    if (JSON.stringify(saved) !== JSON.stringify(publication)) {
      if (publication.slug !== saved.slug && isUnusablePlanSlug(publication.slug)) {
        problem = tPlans.value('public_slug_invalid')
      } else if (!isUnchangedLegacyPublication(publication, saved)) {
        // The server makes an address from the name when there is none.
        const missing = missingPublicationFields(publication).filter((field) => field !== 'slug')
        problem = missingPublicationText((key, params) => tPlans.value(key, params), missing)
      }
    }
    showPublicationErrors.value = !!problem
    return problem
  }

  /** Takes over the edited details and closes them, unless something is missing in them. */
  function applyPlanDetails() {
    if (!planDetails.value) return
    const problem = publicationProblem(buildPublicationPayload(planDetails.value))
    if (problem) {
      toast.add({ title: problem, color: 'error' })
      return
    }
    for (const [key, value] of Object.entries(planDetails.value)) {
      if (JSON.stringify(value) !== JSON.stringify(openedDetails[key])) draftPlan.value[key] = value
    }
    isPlanEditorOpen.value = false
  }

  const storedIds = (ids: Set<string>) => [...ids].filter((id) => !id.startsWith('temp-'))

  /**
   * Saves the blocks and texts of the plan. `sent` gets the database IDs of its new items. A repeat
   * of an unanswered save must be the same request: the server tells from it whether it saved it.
   */
  async function sendArchitect(sent: any, repeated = false) {
    const body = repeated
      ? sent.architect
      : {
          ...sent.architect,
          revision: baseRevision,
          removedWorkoutIds: storedIds(removedIds.workouts),
          removedGeneratedIds: storedIds(removedIds.generated)
        }
    let result: any
    try {
      result = await fetchAny(`/api/library/plans/${planId}/architect`, { method: 'PATCH', body })
    } catch (error: any) {
      const status = Number(error?.statusCode ?? error?.status) || 0
      // Signing in again or waiting helps with these, so the first save is still open.
      const isStillOpen = !status || [401, 429, 502, 503, 504].includes(status)
      if (repeated) {
        if (!isStillOpen) unansweredSave = null
      } else if (!status || status >= 500) {
        unansweredSave = clonePlain(body)
      }
      throw error
    }
    unansweredSave = null
    baseRevision = result?.revision
    applyPersistedIds(result?.idMap || {}, sent)
    applyAdjustedWeeks(result?.adjustedWeeks || {}, sent)
    settleRemovals(body.removedGeneratedIds ?? [])
    // The architecture is committed from here on, even if publication fails
    const {
      revision: _revision,
      removedWorkoutIds: _removedWorkoutIds,
      removedGeneratedIds: _removedGeneratedIds,
      ...architect
    } = sent.architect
    lastSavedSnapshot.value = JSON.stringify({
      architect,
      publication: JSON.parse(lastSavedSnapshot.value).publication
    })
    return result
  }

  async function savePlan() {
    if (!draftPlan.value || saving.value) return
    saving.value = true
    try {
      let result = unansweredSave
        ? await sendArchitect({ architect: clonePlain(unansweredSave) }, true)
        : null
      // Deep copy, so edits made while saving are never counted as saved
      const sent = JSON.parse(serializePlan(draftPlan.value))
      const saved = JSON.parse(lastSavedSnapshot.value)
      if (!result || JSON.stringify(sent.architect) !== JSON.stringify(saved.architect)) {
        const { raceBeforeLastWeek } = result ?? {}
        result = { raceBeforeLastWeek, ...(await sendArchitect(sent)) }
      }
      const previousPublication = saved.publication
      const problem = publicationProblem(sent.publication)
      if (problem) {
        isPlanEditorOpen.value = true
        toast.add({
          title: t.value('architect_publication_not_saved'),
          description: problem,
          color: 'error'
        })
        return
      }
      if (JSON.stringify(previousPublication) !== JSON.stringify(sent.publication)) {
        await fetchAny(`/api/library/plans/${planId}/publication`, {
          method: 'PATCH',
          body: sent.publication
        })
      }
      lastSavedSnapshot.value = JSON.stringify(sent)
      toast.add({ title: t.value('architect_draft_saved'), color: 'success' })
      if (result?.raceBeforeLastWeek) {
        toast.add({
          title: t.value('architect_race_before_end'),
          description: t.value('architect_race_before_end_desc', {
            date: formatDateUTC(result.raceBeforeLastWeek)
          }),
          color: 'warning'
        })
      }
      await refresh()
    } catch (error: any) {
      toast.add({
        title: t.value('architect_draft_save_failed'),
        description: serverError(error) || t.value('architect_draft_save_failed_desc'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  return {
    DAYS,
    blockTypeOptions,
    loading,
    saving,
    isWorkoutDrawerOpen,
    dragOverDayKey,
    draftPlan,
    activeWeekId,
    viewMode,
    chartMetric,
    selectedChartWeekId,
    collapsedBlockIds,
    expandedAnalyticsBlockIds,
    isPlanEditorOpen,
    planDetails,
    isUtilityPanelOpen,
    isBlockEditorOpen,
    isWeekEditorOpen,
    isWorkoutEditorOpen,
    editingBlock,
    editingWeek,
    editingWorkout,
    editingWorkoutTarget,
    workoutTemplates,
    workoutTemplateStatus,
    librarySource,
    sortedBlocks,
    totalWeeks,
    totalWorkouts,
    totalTargetMinutes,
    totalTargetTss,
    hasUnsavedChanges,
    orderedPlanWeeks,
    refreshWorkoutTemplates,
    addBlock,
    removeBlock,
    blockToRemove,
    requestBlockRemoval,
    confirmBlockRemoval,
    weekToTurnOff,
    cancelWeekOff,
    confirmWeekOff,
    openBlockEditor,
    applyBlockEditor,
    openWeekEditor,
    applyWeekEditor,
    updateWeekTarget,
    addWeekToBlock,
    duplicateWeek,
    addWorkout,
    addNote,
    beginWorkoutDraft,
    addWorkoutFromTemplate,
    moveWorkout,
    removeWorkout,
    openWorkoutEditor,
    applyWorkoutEditor,
    cancelWorkoutEditor,
    copyingWorkoutIds,
    copyWorkoutToLibrary,
    saveEditingWorkoutToLibrary,
    workoutEditorMode,
    savePlan,
    showPublicationErrors,
    applyPlanDetails,
    findWeek,
    findBlock,
    orderedWeeks,
    orderedWorkouts,
    renumberPlan
  }
}
