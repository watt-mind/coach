import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stripUnsupportedVideoUrls } from '../../../trigger/utils/strip-unsupported-video-urls'
import { normalizeStructuredStrengthWorkout } from '../../../server/utils/strength-exercise-library'
import { runGenerateStructuredWorkout } from '../../../trigger/generate-structured-workout'
import { runAdjustStructuredWorkout } from '../../../trigger/adjust-structured-workout'

const mocks = vi.hoisted(() => ({
  generateStructuredAnalysis: vi.fn(),
  templateUpdate: vi.fn()
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generateStructuredAnalysis,
  buildConciseWorkoutSummary: () => ''
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    workoutTemplate: {
      findUnique: vi.fn(async () => ({
        id: 'template-1',
        userId: 'user-1',
        type: 'WeightTraining',
        title: 'Strength',
        durationSec: 300,
        structuredWorkout: null,
        user: { featureFlags: { structuredWorkout: { strength: { applyLibraryDefaults: false } } } }
      })),
      update: mocks.templateUpdate
    }
  }
}))

vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => null) }
}))

vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn(async () => []) }
}))

vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

vi.mock('../../../server/utils/structure-generation-run-lifecycle', () => ({
  startStructureGenerationTask: vi.fn(async () => ({ stale: false })),
  finishStructureGenerationTask: vi.fn(),
  failStructureGenerationTaskFromPayload: vi.fn()
}))

const INVENTED = 'https://vimeo.com/12345'
const YOUTUBE = 'https://www.youtube.com/watch?v=abc123XYZ98'

const step = (name: string, videoUrl: string) => ({
  name,
  videoUrl,
  notes: 'Controlled tempo',
  prescriptionMode: 'reps',
  setRows: [{ value: '8', loadValue: '40' }]
})

const aiStructure = () => ({
  coachInstructions: 'Brace.',
  blocks: [
    {
      type: 'single_exercise',
      title: 'Main',
      durationSec: 300,
      steps: [step('Squat', INVENTED), step('Deadlift', YOUTUBE)]
    }
  ]
})

describe('stripUnsupportedVideoUrls', () => {
  it('drops unsupported URLs from block steps and keeps everything else', () => {
    const input = aiStructure()
    const result = stripUnsupportedVideoUrls(input)

    const { videoUrl: _dropped, ...expectedSquat } = step('Squat', INVENTED)
    expect(result).toEqual({
      ...input,
      blocks: [{ ...input.blocks[0], steps: [expectedSquat, step('Deadlift', YOUTUBE)] }]
    })
    expect(input.blocks[0]!.steps[0]!.videoUrl).toBe(INVENTED)
  })

  it.each(['exercises', 'steps'])('cleans a flat %s list', (key) => {
    const result = stripUnsupportedVideoUrls({
      [key]: [
        { name: 'Squat', videoUrl: 'not a url', sets: 3 },
        { name: 'Deadlift', videoUrl: 'https://youtu.be/abc123XYZ98' }
      ]
    })

    expect(result[key]).toEqual([
      { name: 'Squat', sets: 3 },
      { name: 'Deadlift', videoUrl: 'https://youtu.be/abc123XYZ98' }
    ])
    expect(() => normalizeStructuredStrengthWorkout(result)).not.toThrow()
  })

  it('leaves strict validation in place for unstripped payloads', () => {
    expect(() => normalizeStructuredStrengthWorkout(aiStructure())).toThrow(
      'Only valid YouTube URLs'
    )
  })
})

describe('strength generation tasks', () => {
  beforeEach(() => {
    mocks.generateStructuredAnalysis.mockReset().mockImplementation(async () => aiStructure())
    mocks.templateUpdate.mockReset().mockImplementation(async ({ data }) => data)
  })

  it.each([
    [
      'generation',
      () =>
        runGenerateStructuredWorkout({
          workoutTemplateId: 'template-1',
          quotaCheckedAtEnqueue: true
        })
    ],
    [
      'adjustment',
      () =>
        runAdjustStructuredWorkout({
          workoutTemplateId: 'template-1',
          adjustments: {},
          quotaCheckedAtEnqueue: true
        })
    ]
  ])('%s persists the workout without the invented URL', async (_name, run) => {
    await expect(run()).resolves.toMatchObject({ success: true })

    const persisted = JSON.stringify(mocks.templateUpdate.mock.calls[0]![0].data)
    expect(persisted).not.toContain(INVENTED)
    expect(persisted).toContain(YOUTUBE)
    expect(persisted).toContain('Squat')
  })
})
