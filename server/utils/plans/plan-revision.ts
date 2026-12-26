import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { planWeekday } from './template-dates'

const REVISION_FIELDS = {
  isTemplate: true,
  name: true,
  description: true,
  coachNotes: true,
  athleteNotes: true,
  difficulty: true,
  strategy: true,
  recoveryRhythm: true,
  isPublic: true,
  blocks: {
    select: {
      id: true,
      name: true,
      type: true,
      primaryFocus: true,
      durationWeeks: true,
      order: true,
      weeks: {
        select: {
          id: true,
          weekNumber: true,
          volumeTargetMinutes: true,
          tssTarget: true,
          focus: true,
          workouts: {
            select: {
              id: true,
              date: true,
              dayIndex: true,
              title: true,
              description: true,
              type: true,
              durationSec: true,
              tss: true,
              category: true,
              structuredWorkout: true
            }
          }
        }
      }
    }
  }
} satisfies Prisma.TrainingPlanSelect

type PlanContent = Prisma.TrainingPlanGetPayload<{ select: typeof REVISION_FIELDS }>

const byId = <T extends { id: string }>(rows: T[]) =>
  [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

/**
 * Identifies what the plan editor shows and overwrites, so that a save from an older editor can be
 * refused. `updatedAt` does not do: the plan's own misses changes of its workouts, and theirs also
 * changes whenever they are synchronized.
 */
export function planRevision(plan: PlanContent): string {
  const content = [
    plan.name,
    plan.description,
    plan.coachNotes,
    plan.athleteNotes,
    plan.difficulty,
    plan.strategy,
    plan.recoveryRhythm,
    plan.isPublic,
    byId(plan.blocks).map((block) => [
      block.id,
      block.name,
      block.type,
      block.primaryFocus,
      block.durationWeeks,
      block.order,
      byId(block.weeks).map((week) => [
        week.id,
        week.weekNumber,
        week.volumeTargetMinutes,
        week.tssTarget,
        week.focus,
        byId(week.workouts).map((workout) => [
          workout.id,
          planWeekday(plan, workout),
          workout.title,
          workout.description,
          workout.type,
          workout.durationSec,
          workout.tss,
          workout.category,
          workout.structuredWorkout
        ])
      ])
    ])
  ]
  return createHash('sha256').update(JSON.stringify(content)).digest('hex')
}

export async function readPlanRevision(tx: Prisma.TransactionClient, planId: string) {
  return planRevision(
    await tx.trainingPlan.findUniqueOrThrow({ where: { id: planId }, select: REVISION_FIELDS })
  )
}
