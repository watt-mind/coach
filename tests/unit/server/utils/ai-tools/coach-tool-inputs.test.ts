import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { journeyTools } from '../../../../../server/utils/ai-tools/journey'
import { memoryTools } from '../../../../../server/utils/ai-tools/memory'
import { planningTools } from '../../../../../server/utils/ai-tools/planning'
import { profileTools } from '../../../../../server/utils/ai-tools/profile'
import { wellnessTools } from '../../../../../server/utils/ai-tools/wellness'
import { workoutTools } from '../../../../../server/utils/ai-tools/workouts'
import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
import { describeToolOutcome } from '../../../../../server/utils/chat/answer-texts'
import { sportFamily, sportSearchFilter } from '../../../../../shared/sport-family'

const { write, deletePlanned } = vi.hoisted(() => ({ write: vi.fn(), deletePlanned: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/planned-workout-service', () => ({
  updatePlannedWorkoutForUser: write,
  deletePlannedWorkoutForUser: deletePlanned
}))

const settings = { aiRequireToolApproval: true } as any
const planning = planningTools('runner', 'UTC', settings) as any
const workouts = workoutTools('runner', 'UTC', settings) as any
const journey = journeyTools('runner', 'UTC', settings) as any

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.useRealTimers())

describe('dates that are fixed when a tool is called', () => {
  it('adds the year and the day before an approval is shown', () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T10:00:00Z'), toFake: ['Date'] })
    const update = workouts.update_workout.inputSchema.parse({ workout_id: 'w', date: '01-01' })
    const create = workouts.create_manual_workout.inputSchema.parse({
      title: 'Ride',
      date: '12-31',
      duration_seconds: 60
    })
    const event = journey.record_wellness_event.inputSchema.parse({
      timestamp: '7:30',
      event_type: 'SYMPTOM',
      category: 'FATIGUE',
      severity: 3
    })

    expect(update.date).toBe('2026-01-01')
    expect(create.date).toBe('2026-12-31')
    expect(event.timestamp).toBe('2026-12-31T07:30')
    expect(
      workouts.update_workout.inputSchema.parse({ workout_id: 'w', title: 'A' })
    ).not.toHaveProperty('date')
  })
})

describe('changes that would change nothing', () => {
  it.each(['update_planned_workout', 'update_workout'])(
    '%s rejects a field it does not know',
    (tool) => {
      const source = tool === 'update_workout' ? workouts : planning
      const field = tool === 'update_workout' ? 'duration_minutes' : 'duration_seconds'
      const parsed = source[tool].inputSchema.safeParse({ workout_id: 'w', title: 'A', [field]: 5 })

      expect(parsed.success).toBe(false)
      expect(JSON.stringify(parsed.error.issues)).toContain(field)
    }
  )

  it.each([
    ['update_planned_workout', planning, { workout_id: 'w' }],
    ['update_planned_workout', planning, { workout_id: 'w', current_date: '2030-01-01' }],
    ['update_workout_tags', workouts, { workout_id: 'w' }],
    ['update_wellness_event', null, { id: 'e' }],
    ['update_memory', memoryTools('runner') as any, { memoryId: 'm' }],
    ['update_sport_settings', profileTools('runner', 'UTC', settings) as any, { id: 's' }],
    ['update_user_profile', profileTools('runner', 'UTC', settings) as any, {}]
  ])('%s refuses %#', async (tool, source, args) => {
    if (!source) return
    const result = await source[tool].execute(args, {})

    expect(isWriteRefusal(result)).toBe(true)
    expect(result.error).toMatch(/Nothing was saved/)
    expect(write).not.toHaveBeenCalled()
  })
})

describe('dates that a reading tool cannot use', () => {
  const reads: Array<[string, any]> = [
    ['get_wellness_metrics', wellnessTools('runner', 'UTC', { aiRequireToolApproval: true })],
    ['get_wellness_events', journey],
    ['get_planned_workouts', planning],
    ['search_planned_workouts', planning]
  ]

  it.each(reads)('%s refuses them', async (tool, source) => {
    const read = (start_date: string, end_date: string) =>
      source[tool].execute({ query: '', start_date, end_date }, {})

    await expect(read('2026-02-29', '2026-03-02')).resolves.toMatchObject({
      error_code: 'INVALID_CALENDAR_DATE'
    })
    await expect(read('2026-03-02', '2026-03-01')).resolves.toMatchObject({
      error: 'start_date must be on or before end_date'
    })
  })
})

describe('sport search', () => {
  const holds = (name: string, { contains }: any) => name.toLowerCase().includes(contains)
  const finds = (search: string, name: string) => {
    const filter: any = sportSearchFilter(search)
    const words = filter.OR ?? [filter]
    const not = [filter.NOT ?? []].flat()
    return (
      words.some((word: any) => holds(name, { contains: word.type.contains.toLowerCase() })) &&
      !not.some((word: any) => holds(name, word.type))
    )
  }
  const recorded = [
    'Ride',
    'Cycling',
    'VirtualRide',
    'GravelRide',
    'MountainBikeRide',
    'Handcycle',
    'MotorcycleRide',
    'Run',
    'Running',
    'TrailRun',
    'Treadmill',
    'Swim',
    'OpenWaterSwim',
    'Swimrun',
    'Aquabike',
    'Walk',
    'Treadmill Walk',
    'Hike'
  ]

  it.each(['Ride', 'cycling', 'Run', 'running', 'Swim', 'Walk', 'Hike'])(
    'finds every kind of %s and nothing else',
    (search) => {
      const family = sportFamily(search)
      expect(recorded.filter((name) => finds(search, name))).toEqual(
        recorded.filter((name) => sportFamily(name) === family)
      )
    }
  )

  it.each(['GravelRide', 'VirtualRide', 'TrailRun', 'Treadmill', 'Swimrun'])(
    'keeps %s specific',
    (search) => {
      expect(recorded.filter((name) => finds(search, name))).toEqual(
        recorded.filter((name) => name.startsWith(search))
      )
    }
  )
})

describe('what a confirmation says about Intervals.icu', () => {
  it.each(['de', 'en'] as const)('tells that a change still waits (%s)', (locale) => {
    const text = describeToolOutcome(locale, 'update_planned_workout', {
      success: true,
      status: 'QUEUED_FOR_SYNC'
    })
    expect(text).toContain('Intervals.icu')
  })

  it('says nothing about a synced change', () => {
    const result = { success: true, status: 'SYNCED' }
    expect(describeToolOutcome('de', 'update_planned_workout', result)).not.toContain('Intervals')
  })

  it.each([
    [{ syncStatus: 'pending', message: 'pending' }, 'chat_delete_pending', 'automatisch'],
    [{ staysInIntervals: true }, 'chat_delete_kept_imported', 'importiert']
  ])('tells what a deletion leaves there %#', async (deleted, code, word) => {
    const { SERVER_MESSAGES } = await import('../../../../../shared/server-messages')
    deletePlanned.mockResolvedValue({
      ...deleted,
      message: SERVER_MESSAGES[code as keyof typeof SERVER_MESSAGES]
    })
    const result = await planning.delete_planned_workout.execute({ workout_id: 'w' }, {})

    expect(describeToolOutcome('de', 'delete_planned_workout', result)).toContain(word)
  })

  it('tells of intervals in the making and of an outdated analysis', () => {
    expect(
      describeToolOutcome('de', 'update_planned_workout', { structure_generation: 'queued' })
    ).toContain('Intervalle')
    expect(describeToolOutcome('de', 'update_workout', { analysis_outdated: true })).toContain(
      'Analyse'
    )
  })
})
