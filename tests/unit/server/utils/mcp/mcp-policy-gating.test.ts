import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workoutTools } from '../../../../../server/utils/ai-tools/workouts'
import { planningTools } from '../../../../../server/utils/ai-tools/planning'
import { executeMcpTool } from '../../../../../server/utils/mcp/execution'

const mocks = vi.hoisted(() => ({
  workoutRepo: {
    getById: vi.fn(),
    update: vi.fn(),
    delete: vi.fn()
  },
  plannedWorkoutRepo: {
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  },
  prisma: {
    workoutStructureGenerationRun: { findFirst: async () => null },
    plannedWorkout: {
      findFirst: vi.fn(),
      findUnique: vi.fn()
    },
    trainingAvailability: {
      findFirst: vi.fn(async () => null)
    },
    workout: {
      findFirst: vi.fn()
    },
    mcpToolExecution: {
      create: vi.fn(async () => ({ id: 'audit-1' })),
      update: vi.fn()
    },
    user: {
      findUnique: vi.fn(async () => ({ id: 'user-1', timezone: 'UTC' }))
    }
  },
  enqueueWorkoutAnalysis: vi.fn(),
  enqueueStructureGeneration: vi.fn(),
  checkQuota: vi.fn(),
  updatePlannedWorkoutForUser: vi.fn(),
  deletePlannedWorkoutForUser: vi.fn(),
  autoUpload: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({ prisma: mocks.prisma }))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: mocks.workoutRepo
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: mocks.plannedWorkoutRepo
}))
vi.mock('../../../../../server/utils/workout-analysis-enqueue', () => ({
  enqueueWorkoutAnalysis: mocks.enqueueWorkoutAnalysis
}))
vi.mock('../../../../../server/utils/planned-workout-structure-trigger', () => ({
  buildStructureGenerationMessage: () => 'created',
  enqueuePlannedWorkoutStructureGeneration: mocks.enqueueStructureGeneration,
  enqueuePlannedWorkoutStructureAdjustment: vi.fn()
}))
vi.mock('../../../../../server/utils/quotas/engine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../server/utils/quotas/engine')>()
  return {
    ...actual,
    checkQuota: mocks.checkQuota
  }
})
vi.mock('../../../../../server/utils/planned-workout-service', () => ({
  updatePlannedWorkoutForUser: mocks.updatePlannedWorkoutForUser,
  deletePlannedWorkoutForUser: mocks.deletePlannedWorkoutForUser,
  publishPlannedWorkoutToIntervals: vi.fn(),
  takeOverPlannedWorkout: vi.fn()
}))
vi.mock('../../../../../server/utils/intervals-sync', () => ({
  syncPlannedWorkoutToIntervals: vi.fn(),
  autoUploadPlannedWorkoutToIntervalsIfEnabled: mocks.autoUpload
}))
vi.mock('../../../../../server/utils/default-start-time', () => ({
  getDefaultWorkoutStartTime: vi.fn(async () => null),
  resolveNewWorkoutStartTime: vi.fn(() => null)
}))
vi.mock('../../../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn(async () => ({ aiRequireToolApproval: false }))
}))
vi.mock('../../../../../server/utils/quotas/http', () => ({
  assertQuotaAllowed: vi.fn()
}))

const aiSettings = { aiRequireToolApproval: false } as any
const execOpts = { toolCallId: '1', messages: [], context: {} }

describe('MCP-only policy gating (Findings 11 & 28)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not queue workout analysis for MCP without ai:generate, but keeps queueing for in-app chat', async () => {
    mocks.workoutRepo.getById.mockResolvedValue({
      id: 'w-1',
      title: 'Tempo Ride',
      date: new Date('2026-04-15T00:00:00Z'),
      aiAnalysis: null,
      aiAnalysisJson: null,
      aiAnalysisStatus: 'NOT_STARTED',
      updatedAt: new Date()
    })

    const mcpRes = (await workoutTools('user-1', 'UTC', aiSettings, {
      scopes: new Set(['workout:read']),
      enabledPhases: new Set(['read'])
    }).get_workout_analysis.execute!({ workout_id: 'w-1' }, execOpts)) as any

    expect(mocks.enqueueWorkoutAnalysis).not.toHaveBeenCalled()
    expect(mcpRes.analysis_queued).toBe(false)
    expect(mcpRes.message).toMatch(/AI generation is not enabled/i)

    mocks.enqueueWorkoutAnalysis.mockResolvedValue({
      queued: true,
      status: 'PENDING',
      runId: 'run-1'
    })
    const chatRes = (await workoutTools('user-1', 'UTC', aiSettings).get_workout_analysis.execute!(
      { workout_id: 'w-1' },
      execOpts
    )) as any

    expect(mocks.enqueueWorkoutAnalysis).toHaveBeenCalledTimes(1)
    expect(chatRes.analysis_queued).toBe(true)
  })

  it('creates and updates planned workouts without generating structure when MCP lacks ai:generate', async () => {
    mocks.prisma.plannedWorkout.findUnique.mockResolvedValue(null)
    mocks.plannedWorkoutRepo.create.mockResolvedValue({
      id: 'pw-1',
      externalId: 'ext-1',
      date: new Date('2026-04-16T00:00:00Z'),
      startTime: null,
      title: 'Endurance',
      description: 'Z2',
      type: 'Ride',
      durationSec: 3600,
      tss: 50,
      managedBy: 'COACH_WATTS'
    })

    const mcpCtx = {
      scopes: new Set(['planning:write']),
      enabledPhases: new Set<'read' | 'write' | 'async'>(['write'])
    }
    const createRes = (await planningTools('user-1', 'UTC', aiSettings, mcpCtx)
      .create_planned_workout.execute!(
      {
        date: '2026-04-16',
        title: 'Endurance',
        type: 'Ride',
        duration_minutes: 60,
        generate_structure: true
      },
      execOpts
    )) as any

    expect(createRes.success).toBe(true)
    expect(createRes.workout_id).toBe('pw-1')
    expect(createRes.structure_generation).toBe('skipped')
    expect(createRes.structure_generation_skipped_reason).toBe('ai_generation_not_permitted')
    expect(mocks.checkQuota).not.toHaveBeenCalled()
    expect(mocks.enqueueStructureGeneration).not.toHaveBeenCalled()

    mocks.plannedWorkoutRepo.getById.mockResolvedValue({ id: 'pw-1' })
    mocks.updatePlannedWorkoutForUser.mockResolvedValue({
      workout: { id: 'pw-1' },
      syncStatus: 'LOCAL_ONLY'
    })
    const updateRes = (await planningTools('user-1', 'UTC', aiSettings, mcpCtx)
      .update_planned_workout.execute!(
      { workout_id: 'pw-1', title: 'Updated', generate_structure: true },
      execOpts
    )) as any

    expect(updateRes.success).toBe(true)
    expect(updateRes.structure_generation).toBe('skipped')
    expect(updateRes.structure_generation_skipped_reason).toBe('ai_generation_not_permitted')
    expect(mocks.updatePlannedWorkoutForUser).toHaveBeenCalledWith(
      'user-1',
      'pw-1',
      expect.any(Object),
      { publishLocal: false, restartGeneration: true, returnPendingOnSyncError: true }
    )
    expect(mocks.enqueueStructureGeneration).not.toHaveBeenCalled()
  })

  it('requires planning scopes for planned-workout branches in MCP tools only', async () => {
    mocks.workoutRepo.getById.mockResolvedValue(null)
    mocks.prisma.plannedWorkout.findFirst.mockResolvedValue({ id: 'pw-1', title: 'Planned' })
    mocks.plannedWorkoutRepo.getById.mockResolvedValue({ id: 'pw-1', description: '' })

    const workoutOnlyMcp = {
      scopes: new Set(['workout:read', 'workout:write']),
      enabledPhases: new Set<'read' | 'write' | 'async'>(['read', 'write'])
    }

    const detailsRes = (await workoutTools('user-1', 'UTC', aiSettings, workoutOnlyMcp)
      .get_workout_details.execute!({ workout_id: 'pw-1' }, execOpts)) as any
    expect(detailsRes).toEqual({ error: 'Workout not found' })
    expect(mocks.prisma.plannedWorkout.findFirst).not.toHaveBeenCalled()

    const notesRes = (await workoutTools('user-1', 'UTC', aiSettings, workoutOnlyMcp)
      .update_workout_notes.execute!({ workout_id: 'pw-1', notes: 'Note' }, execOpts)) as any
    expect(notesRes).toEqual({ error: 'Workout not found' })
    expect(mocks.plannedWorkoutRepo.getById).not.toHaveBeenCalled()

    const deleteRes = (await planningTools('user-1', 'UTC', aiSettings, workoutOnlyMcp)
      .delete_workout.execute!({ workout_id: 'pw-1' }, execOpts)) as any
    expect(deleteRes.success).toBe(false)
    expect(mocks.deletePlannedWorkoutForUser).not.toHaveBeenCalled()
  })

  it('maps quotaExceeded errors thrown inside an MCP tool to quota_exceeded', async () => {
    const quotaError = Object.assign(new Error('Quota exceeded'), {
      statusCode: 429,
      quotaExceeded: true
    })

    const result = await executeMcpTool(
      {
        userId: 'user-1',
        appId: 'app-1',
        tokenId: 'token-quota',
        scopes: ['planning:write', 'ai:generate'],
        requestId: 'req-quota',
        authInfo: {} as any
      },
      'generate_planned_workout_structure',
      { workout_id: 'pw-1' },
      {
        enabledPhases: new Set(['async']) as any,
        registryTools: {
          generate_planned_workout_structure: {
            execute: vi.fn().mockRejectedValue(quotaError)
          }
        }
      }
    )

    expect(result.isError).toBe(true)
    expect((result.content[0] as any).text).toContain('quota_exceeded')
    expect(mocks.prisma.mcpToolExecution.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ errorCode: 'quota_exceeded' })
      })
    )
  })
})
