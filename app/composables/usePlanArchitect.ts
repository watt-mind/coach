import { ref, computed, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTranslate } from '@tolgee/vue'
import { useToast } from '#imports'
import {
  isUnchangedLegacyPublication,
  isUnusablePlanSlug,
  missingPublicationFields
} from '#shared/public-plans'
import { missingPublicationText } from '~/utils/plan-publication'

export type ViewMode = 'board' | 'table'
export type ChartMetric = 'tss' | 'minutes'
export type PlanItemKind = 'workout' | 'note'

export function usePlanArchitect(planId: string) {
  const toast = useToast()
  const { t } = useTranslate('library')
  const { serverError } = useServerMessage()
  const { t: tPlans } = useTranslate('plans')
  const router = useRouter()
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
      }
    },
    { immediate: true }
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
            tss: workout.tss || 0,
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
            tss: Number(workout.tss) || 0,
            category: workout.category || null,
            structuredWorkout: workout.structuredWorkout || null,
            libraryTemplateId: workout.libraryTemplateId
          }))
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
          .forEach((week: any, weekIndex: number) => {
            week.weekNumber = globalWeek
            week.workouts = (week.workouts || []).map((workout: any) => ({
              ...workout,
              weekIndex: globalWeek
            }))
            globalWeek += 1
            if (!week.focus) week.focus = `Week ${weekIndex + 1} focus`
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
        volumeTargetMinutes: 240,
        tssTarget: 150,
        focus: `Week ${index + 1} focus`,
        workouts: []
      }))
    })
    renumberPlan()
    toast.add({ title: t.value('architect_draft_block_added'), color: 'success' })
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
    week.focus = editingWeek.value.focus || null
    const volumeTargetMinutes = Number(editingWeek.value.volumeTargetMinutes) || 0
    const tssTarget = Number(editingWeek.value.tssTarget) || 0
    // Hours lowered to 0 make a week off, which carries no load either. A week can also be planned
    // by its load alone, so a TSS target entered along with 0 hours stays.
    const isTurnedOff =
      !volumeTargetMinutes && week.volumeTargetMinutes > 0 && tssTarget === week.tssTarget
    week.volumeTargetMinutes = volumeTargetMinutes
    week.tssTarget = isTurnedOff ? 0 : tssTarget
    isWeekEditorOpen.value = false
    editingWeek.value = null
    editingWeekTarget.value = null
    toast.add({ title: t.value('architect_draft_week_updated'), color: 'success' })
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
      volumeTargetMinutes: 240,
      tssTarget: 150,
      focus: `Week ${nextWeekNum} focus`,
      workouts: []
    })
    renumberPlan()
    toast.add({ title: t.value('architect_draft_week_added'), color: 'success' })
  }

  function duplicateWeek(blockId: string, weekId: string) {
    if (!draftPlan.value) return
    const block = draftPlan.value.blocks.find((entry: any) => entry.id === blockId)
    const source = block?.weeks.find((entry: any) => entry.id === weekId)
    if (!block || !source) return
    const clone = clonePlain(source)
    clone.id = tempId('week')
    clone.weekNumber = source.weekNumber + 1
    clone.focus = source.focus
      ? tPlans.value('architect_default_copy', { name: source.focus })
      : tPlans.value('architect_default_week_copy')
    clone.workouts = (clone.workouts || []).map((workout: any) => ({
      ...workout,
      id: tempId('workout'),
      weekIndex: clone.weekNumber,
      // A copy within the plan is not another use of the library session
      libraryTemplateId: undefined
    }))
    const sourceIndex = block.weeks.findIndex((entry: any) => entry.id === weekId)
    block.weeks.splice(sourceIndex + 1, 0, clone)
    renumberPlan()
    toast.add({ title: t.value('architect_draft_week_duplicated'), color: 'success' })
  }

  function createPlanItem(week: any, dayIndex: number, kind: PlanItemKind, source: any = {}) {
    const isNote = kind === 'note'
    const hasTss = source.tss !== undefined && source.tss !== null && source.tss !== ''
    const item = {
      id: tempId('workout'),
      dayIndex,
      weekIndex: week.weekNumber,
      title:
        source.title ||
        tPlans.value(isNote ? 'architect_default_note' : 'architect_default_workout'),
      description: source.description || '',
      type: source.type || (isNote ? 'Note' : 'Workout'),
      durationSec: isNote ? 0 : Number(source.durationSec) || 1800,
      // Without a TSS of its own, a structured session is estimated from its steps on save.
      tss: isNote ? 0 : hasTss ? Number(source.tss) || 0 : source.structuredWorkout ? 0 : 20,
      category: source.category || (isNote ? 'Note' : 'Workout'),
      structuredWorkout: isNote ? null : (source.structuredWorkout ?? null),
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
    workout.title = editingWorkout.value.title || tPlans.value('architect_default_untitled')
    workout.description = editingWorkout.value.description || ''
    workout.type = editingWorkout.value.type || 'Workout'
    workout.category = editingWorkout.value.category || 'Workout'
    const isNote =
      workout.category === 'Note' ||
      workout.type === 'Note' ||
      editingWorkout.value.category === 'Note' ||
      editingWorkout.value.type === 'Note'
    workout.durationSec = isNote ? 0 : (Number(editingWorkout.value.durationMinutes) || 0) * 60
    workout.tss = isNote ? 0 : Number(editingWorkout.value.tss) || 0
    workout.structuredWorkout = isNote ? null : (workout.structuredWorkout ?? null)
    closeWorkoutEditor()
    toast.add({
      title: t.value(isNote ? 'architect_draft_note_updated' : 'architect_draft_workout_updated'),
      color: 'success'
    })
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
    for (const plan of [draftPlan.value, sent.publication]) {
      if (plan?.sampleWeekIds) plan.sampleWeekIds = plan.sampleWeekIds.map(persisted)
    }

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

  /** Closes the details of the plan, unless something is missing in them. */
  function applyPlanDetails() {
    const problem = publicationProblem()
    if (problem) toast.add({ title: problem, color: 'error' })
    else isPlanEditorOpen.value = false
  }

  async function savePlan() {
    if (!draftPlan.value) return
    saving.value = true
    try {
      // Deep copy, so edits made while saving are never counted as saved
      const sent = JSON.parse(serializePlan(draftPlan.value))
      const result = await fetchAny(`/api/library/plans/${planId}/architect`, {
        method: 'PATCH',
        body: sent.architect
      })
      applyPersistedIds(result?.idMap || {}, sent)
      // The architecture is committed from here on, even if publication fails
      const previousPublication = JSON.parse(lastSavedSnapshot.value).publication
      lastSavedSnapshot.value = JSON.stringify({
        architect: sent.architect,
        publication: previousPublication
      })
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
    openBlockEditor,
    applyBlockEditor,
    openWeekEditor,
    applyWeekEditor,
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
