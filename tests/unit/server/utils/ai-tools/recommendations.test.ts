import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recommendationTools } from '../../../../../server/utils/ai-tools/recommendations'
import { recommendationRepository } from '../../../../../server/utils/repositories/recommendationRepository'
import { activityRecommendationRepository } from '../../../../../server/utils/repositories/activityRecommendationRepository'
import { acceptActivityRecommendation } from '../../../../../server/utils/recommendation-actions'

vi.mock('../../../../../server/utils/repositories/recommendationRepository', () => ({
  recommendationRepository: {
    findById: vi.fn(),
    list: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: {
    findToday: vi.fn(),
    findById: vi.fn()
  }
}))

const isObsolete = vi.hoisted(() => vi.fn(async () => false))
vi.mock('../../../../../server/utils/recommendation-inputs', () => ({
  isTodaysAdviceObsolete: isObsolete
}))

const { completeProfile } = vi.hoisted(() => ({ completeProfile: vi.fn() }))
vi.mock('../../../../../server/utils/recommendation-actions', () => ({
  acceptActivityRecommendation: vi.fn(),
  completeProfileRecommendation: completeProfile,
  dismissRecommendation: vi.fn()
}))

describe('recommendationTools', () => {
  const userId = 'user-123'
  const timezone = 'UTC'
  const tools = recommendationTools(userId, timezone)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue(null)
    vi.mocked(recommendationRepository.list).mockResolvedValue([])
  })

  it('says that advice is out of date instead of offering it', async () => {
    const today = new Date(new Date().toISOString().slice(0, 10))
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'rec-1',
      date: today,
      status: 'COMPLETED',
      recommendation: 'modify',
      analysisJson: { suggested_modifications: { new_title: 'Tempo' } }
    } as any)
    const recommend = () =>
      tools.recommend_workout.execute!({ day_of_week: today.getUTCDay() }, {
        toolCallId: 'tool-1',
        messages: [],
        context: {}
      } as any) as Promise<any>
    expect(await recommend()).not.toHaveProperty('note')
    isObsolete.mockResolvedValueOnce(true)
    expect(await recommend()).toMatchObject({
      note: expect.stringContaining('out of date'),
      next_action: expect.stringContaining('do not offer to accept it')
    })
  })

  it('completes the version of a profile recommendation that was shown (CW-1338)', async () => {
    const generatedAt = '2026-08-10T10:00:00.123Z'

    await tools.accept_recommendation.execute!(
      { recommendation_id: 'rec-1', source: 'profile', generated_at: generatedAt },
      { toolCallId: 'tool-1', messages: [], context: {} } as any
    )

    expect(completeProfile).toHaveBeenCalledWith(userId, 'rec-1', generatedAt)
  })

  it('needs the shown version of a profile recommendation from the chat model only', () => {
    const input = { recommendation_id: 'rec-1', source: 'profile' }
    const accepts = (chat: typeof tools, value: object) =>
      (chat.accept_recommendation.inputSchema as any).safeParse(value).success

    expect(accepts(tools, input)).toBe(false)
    expect(accepts(tools, { ...input, generated_at: '2026-08-10T10:00:00.123Z' })).toBe(true)
    expect(accepts(tools, { recommendation_id: 'rec-1' })).toBe(true)
    expect(accepts(recommendationTools(userId, timezone, {} as any), input)).toBe(true)
  })

  it.each([
    ['2020-01-01', 0],
    ['2999-01-01', 1]
  ])('accepts a workout recommendation for %s only while its day is not over', async (date, n) => {
    vi.mocked(activityRecommendationRepository.findById).mockResolvedValueOnce({
      date: new Date(`${date}T00:00:00Z`)
    } as any)
    vi.mocked(acceptActivityRecommendation).mockResolvedValueOnce({ success: true } as any)

    const result: any = await tools.accept_recommendation.execute!({ recommendation_id: 'rec-1' }, {
      toolCallId: 'tool-1',
      messages: [],
      context: {}
    } as any)

    expect(acceptActivityRecommendation).toHaveBeenCalledTimes(n)
    expect(result.success).toBe(n === 1)
  })

  it('makes workout recommendations explicit that they are not scheduled or synced', async () => {
    const tools = recommendationTools('user-1', 'Europe/Budapest')

    const result = await tools.recommend_workout.execute(
      {
        day_of_week: 5,
        bike_access: true,
        indoor_only: true,
        notes: 'Testing MyWhoosh sync'
      },
      { toolCallId: 'tool-1', messages: [], context: {} }
    )

    expect(result).toEqual(
      expect.objectContaining({
        created: false,
        synced: false,
        success: false,
        next_action: expect.stringContaining('create_planned_workout')
      })
    )
  })

  it('returns today activity recommendation when available', async () => {
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'act-rec-1',
      recommendation: 'proceed',
      confidence: 0.9,
      reasoning: 'Readiness is good.',
      status: 'COMPLETED',
      analysisJson: null,
      plannedWorkout: {
        id: 'pw-1',
        title: 'Easy Run',
        type: 'Run',
        durationSec: 3600,
        tss: 45,
        description: 'Zone 2 aerobic run.'
      }
    } as any)

    const result: any = await tools.recommend_workout.execute(
      { day_of_week: 2 },
      { toolCallId: 'tool-1', messages: [], context: {} }
    )

    expect(result.recommendation).toEqual(
      expect.objectContaining({
        source: 'activity_recommendation',
        title: 'Easy Run',
        type: 'Run',
        planned_workout_id: 'pw-1'
      })
    )
  })

  it('does not default the sport type to Ride when the planned workout has no type set', async () => {
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'act-rec-2',
      recommendation: 'proceed',
      confidence: 0.8,
      reasoning: 'Readiness is good.',
      status: 'COMPLETED',
      analysisJson: null,
      plannedWorkout: {
        id: 'pw-2',
        title: 'Untyped session',
        type: null,
        durationSec: 1800,
        tss: 30,
        description: null
      }
    } as any)

    const result: any = await tools.recommend_workout.execute(
      { day_of_week: 3 },
      { toolCallId: 'tool-1', messages: [], context: {} }
    )

    expect(result.recommendation).toEqual(
      expect.objectContaining({
        source: 'activity_recommendation',
        title: 'Untyped session',
        type: undefined,
        planned_workout_id: 'pw-2'
      })
    )
  })

  it('derives the sport type from the suggested_modifications.new_type field for a running suggestion', async () => {
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'act-rec-3',
      recommendation: 'modify',
      confidence: 0.7,
      reasoning: 'Fatigue detected, suggest an easier run instead.',
      status: 'COMPLETED',
      plannedWorkout: null,
      analysisJson: {
        suggested_modifications: {
          action: 'modify',
          new_title: 'Recovery Run',
          new_type: 'Run',
          new_tss: 25,
          new_duration_min: 40,
          zone_adjustments: 'Zone 1-2 only',
          description: 'Easy recovery run.'
        }
      }
    } as any)

    const result: any = await tools.recommend_workout.execute(
      { day_of_week: 4 },
      { toolCallId: 'tool-1', messages: [], context: {} }
    )

    expect(result.recommendation).toEqual(
      expect.objectContaining({
        source: 'activity_recommendation',
        title: 'Recovery Run',
        type: 'Run'
      })
    )
  })

  describe('with a planned ride', () => {
    const recommend = async (
      rec: Record<string, unknown>,
      args: { bike_access?: boolean } = {}
    ) => {
      vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
        id: 'act-rec-5',
        confidence: 0.7,
        reasoning: 'Fatigue detected.',
        status: 'COMPLETED',
        plannedWorkout: {
          id: 'pw-1',
          title: 'Threshold ride',
          type: 'Ride',
          durationSec: 3600,
          tss: 80,
          description: 'Hard.'
        },
        ...rec
      } as any)
      return (await tools.recommend_workout.execute!(
        { day_of_week: 4, ...args },
        { toolCallId: 'tool-1', messages: [], context: {} }
      )) as any
    }
    const run = {
      suggested_modifications: { new_title: 'Recovery run', new_type: 'Run', new_tss: 25 }
    }

    it('offers the run that replaces it to an athlete without a bike', async () => {
      const result = await recommend(
        { recommendation: 'modify', analysisJson: run },
        { bike_access: false }
      )

      expect(result.recommendation).toMatchObject({
        title: 'Recovery run',
        type: 'Run',
        tss: 25,
        duration_minutes: 60,
        planned_workout_id: 'pw-1',
        replaces: 'Threshold ride'
      })
      expect(result.next_action).toContain('accept_recommendation')
    })

    it('offers a rest day without a bike', async () => {
      const { recommendation, next_action } = await recommend(
        { recommendation: 'rest', analysisJson: {} },
        { bike_access: false }
      )

      // There is nothing to accept without suggested modifications.
      expect(next_action).toContain('delete_planned_workout')

      expect(recommendation).toMatchObject({ type: 'Rest', duration_minutes: undefined })
    })

    it.each([
      { recommendation: 'proceed', analysisJson: run },
      { recommendation: 'modify', analysisJson: null },
      { recommendation: 'modify', analysisJson: run, userAccepted: true }
    ])('keeps the planned workout for %o', async (rec) => {
      expect((await recommend(rec)).recommendation.title).toBe('Threshold ride')
      expect((await recommend(rec, { bike_access: false })).error).toContain('needs a bike')
    })
  })

  it('maps a Gym suggestion to the WeightTraining sport type instead of defaulting to Ride', async () => {
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'act-rec-4',
      recommendation: 'modify',
      confidence: 0.7,
      reasoning: 'Suggest strength training instead.',
      status: 'COMPLETED',
      plannedWorkout: null,
      analysisJson: {
        suggested_modifications: {
          action: 'modify',
          new_title: 'Strength Session',
          new_type: 'Gym',
          new_tss: 20,
          new_duration_min: 45,
          zone_adjustments: '',
          description: 'Strength training session.'
        }
      }
    } as any)

    const result: any = await tools.recommend_workout.execute(
      { day_of_week: 6 },
      { toolCallId: 'tool-1', messages: [], context: {} }
    )

    expect(result.recommendation).toEqual(
      expect.objectContaining({
        source: 'activity_recommendation',
        title: 'Strength Session',
        type: 'WeightTraining'
      })
    )
  })

  describe('get_recommendation_details', () => {
    it('should return details when found', async () => {
      const mockRec = { id: 'rec1', userId, status: 'ACTIVE' }
      vi.mocked(recommendationRepository.findById).mockResolvedValue(mockRec as any)

      const result = await tools.get_recommendation_details.execute(
        { recommendation_id: 'rec1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(recommendationRepository.findById).toHaveBeenCalledWith('rec1', userId)
      expect(result).toEqual(mockRec)
    })

    it('finds the daily recommendation that recommend_workout returned (CW-1411)', async () => {
      vi.mocked(recommendationRepository.findById).mockResolvedValue(null)
      vi.mocked(activityRecommendationRepository.findById).mockResolvedValueOnce({
        id: 'act-1',
        date: new Date('2026-03-10T00:00:00Z'),
        status: 'COMPLETED',
        recommendation: 'modify',
        confidence: 0.8,
        reasoning: 'Tired',
        analysisJson: { suggested_modifications: { new_title: 'Easy spin' } },
        plannedWorkout: null
      } as any)

      const result = await tools.get_recommendation_details.execute(
        { recommendation_id: 'act-1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(activityRecommendationRepository.findById).toHaveBeenCalledWith('act-1', userId)
      expect(result).toMatchObject({
        recommendation_id: 'act-1',
        title: 'Easy spin',
        date: '2026-03-10',
        accepted: false
      })
    })

    it('should return error when not found', async () => {
      vi.mocked(recommendationRepository.findById).mockResolvedValue(null)

      const result = await tools.get_recommendation_details.execute(
        { recommendation_id: 'rec1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ error: 'Recommendation not found' })
    })
  })

  describe('list_pending_recommendations', () => {
    it('signals a sixth result without returning it', async () => {
      vi.mocked(recommendationRepository.list).mockResolvedValueOnce(Array(6).fill({ id: 'r' }))
      expect(
        await tools.list_pending_recommendations.execute!({ status: 'ACTIVE', limit: 5 }, {} as any)
      ).toMatchObject({ count: 5, has_more: true, recommendations: Array(5).fill({ id: 'r' }) })
    })
    it('should return list of recommendations', async () => {
      const mockRecs = [
        { id: 'rec1', priority: 'HIGH' },
        { id: 'rec2', priority: 'LOW' }
      ]
      vi.mocked(recommendationRepository.list).mockResolvedValue(mockRecs as any)

      const result = await tools.list_pending_recommendations.execute({ status: 'ACTIVE' } as any, {
        toolCallId: '1',
        messages: [],
        context: {}
      })

      expect(recommendationRepository.list).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          status: 'ACTIVE',
          limit: 6,
          select: expect.any(Object)
        })
      )
      expect(result).toEqual({ count: 2, recommendations: mockRecs, has_more: false })
    })

    it('leaves the priority to the query, so the limit applies to matching ones', async () => {
      vi.mocked(recommendationRepository.list).mockResolvedValue([{ id: 'rec1' }] as any)

      const result: any = await tools.list_pending_recommendations.execute(
        { status: 'ACTIVE', priority: 'high', limit: 1 } as any,
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(recommendationRepository.list).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          status: 'ACTIVE',
          priority: 'high',
          limit: 2,
          select: expect.any(Object)
        })
      )
      expect(result.count).toBe(1)
    })
  })

  describe('the day and the limits the user names', () => {
    const recommend = (args: any): Promise<any> =>
      tools.recommend_workout.execute!(args, {
        toolCallId: '1',
        messages: [],
        context: {}
      }) as any
    const daily = (type: string) => ({
      id: 'act-1',
      recommendation: 'proceed',
      confidence: 0.9,
      reasoning: 'Ready.',
      status: 'COMPLETED',
      analysisJson: null,
      plannedWorkout: { id: 'pw-1', title: 'Hills', type, durationSec: 3600, tss: 60 }
    })

    beforeEach(() => {
      vi.useFakeTimers()
      // A Wednesday
      vi.setSystemTime(new Date('2026-03-11T09:00:00Z'))
      vi.mocked(activityRecommendationRepository.findToday).mockImplementation((async (
        _userId: string,
        date: Date
      ) => (date.toISOString().startsWith('2026-03-11') ? daily('Ride') : null)) as any)
    })
    afterEach(() => vi.useRealTimers())

    it("does not offer today's ride for tomorrow", async () => {
      expect((await recommend({ day_of_week: 3 })).recommendation.title).toBe('Hills')

      const tomorrow = await recommend({ day_of_week: 4, bike_access: false, indoor_only: true })
      expect(tomorrow).toMatchObject({ success: false })
      expect(tomorrow.recommendation).toBeUndefined()
      expect(activityRecommendationRepository.findToday).toHaveBeenLastCalledWith(
        userId,
        new Date('2026-03-12T00:00:00Z')
      )
    })

    it('says that general advice is not made for the day', async () => {
      vi.mocked(recommendationRepository.list).mockResolvedValue([
        { id: 'rec-1', title: 'Raise your cadence' }
      ] as any)

      const result = await recommend({ day_of_week: 2 })
      expect(result.recommendation.source).toBe('profile_recommendation')
      expect(result.note).toContain('no workout recommendation for 2026-03-17')
    })

    it.each([
      ['Ride', { bike_access: false }, 'needs a bike'],
      ['WeightTraining', { gym_access: false }, 'needs a gym'],
      ['GravelRide', { indoor_only: true }, 'outdoor workout']
    ])('says that a %s does not fit %j', async (type, limits, reason) => {
      vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue(daily(type) as any)

      const result = await recommend({ day_of_week: 3, ...limits })
      expect(result).toMatchObject({ success: false, error: expect.stringContaining(reason) })
    })

    it.each([
      ['VirtualSki', 'Hills', undefined],
      ['Walk', 'Treadmill walk', undefined],
      ['Hike', 'Hills', '40 min on the treadmill at 8%']
    ])('keeps a %s that is done indoors', async (type, title, description) => {
      const rec: any = daily(type)
      Object.assign(rec.plannedWorkout, { title, description })
      vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue(rec)

      const result = await recommend({ day_of_week: 3, indoor_only: true })
      expect(result.recommendation?.title).toBe(title)
    })

    it('keeps a ride that can be done on a trainer', async () => {
      const result = await recommend({ day_of_week: 3, indoor_only: true })
      expect(result.recommendation.title).toBe('Hills')
      expect(result.note).toContain('indoors')
    })
  })

  it('does not have a session that is on the calendar created again', async () => {
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'act-rec-9',
      recommendation: 'proceed',
      confidence: 0.9,
      reasoning: 'Fresh.',
      status: 'COMPLETED',
      analysisJson: {},
      plannedWorkout: { id: 'pw-9', title: 'Ride', type: 'Ride', durationSec: 3600, tss: 50 }
    } as any)

    const result: any = await tools.recommend_workout.execute(
      { day_of_week: 3 },
      { toolCallId: 'tool-1', messages: [], context: {} }
    )

    expect(result.next_action).toContain('already on the calendar')
    expect(result.next_action).not.toContain('create_planned_workout')
  })
})
