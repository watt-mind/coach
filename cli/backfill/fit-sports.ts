import { Command } from 'commander'
import chalk from 'chalk'
import type { PrismaClient } from '@prisma/client'
import { normalizeFitSport } from '../../server/utils/activity-mapping'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'
import {
  addRepairOptions,
  describeError,
  readRepairUndoFile,
  RepairUndoFile,
  runRepair,
  UndoWriteError
} from './repair-undo'

const BATCH_SIZE = 500

export type FitSportStep = { id: string; before: string; after: string }

/** The spelling of older imports: the name of the FIT sport with a capital letter. */
const oldSpelling = (sport: string) => sport.charAt(0).toUpperCase() + sport.slice(1).toLowerCase()

/** What the workout should be called, or null when its type is not one that an old import wrote. */
export function repairedFitType(type: string, extrasMeta: unknown): string | null {
  const session = (
    extrasMeta as { sessionSummary?: { sport?: unknown; subSport?: unknown } | null } | null
  )?.sessionSummary
  const sport = typeof session?.sport === 'string' ? session.sport : type
  // Some imports wrote `Other` for a sport without a type of its own.
  if (type !== 'Other' && oldSpelling(sport) !== type) return null
  const repaired = normalizeFitSport(sport, session?.subSport)
  // A file that names no sport has nothing better
  return repaired === type || repaired === 'Other' ? null : repaired
}

export async function* findOldFitTypes(
  prisma: PrismaClient,
  userId?: string
): AsyncGenerator<FitSportStep> {
  let lastId = ''
  while (true) {
    const workouts = await prisma.workout.findMany({
      where: {
        id: { gt: lastId },
        source: 'fit_file',
        type: { not: null },
        // The athlete chose it
        NOT: { manuallyEditedFields: { has: 'type' } },
        ...(userId && { userId })
      },
      select: { id: true, type: true },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE
    })
    if (workouts.length === 0) return
    lastId = workouts.at(-1)!.id
    const metaById = await workoutStreamRepository.findExtrasMetaByWorkoutIds(
      workouts.map(({ id }) => id)
    )
    for (const { id, type } of workouts) {
      const after = repairedFitType(type!, metaById.get(id))
      if (after) yield { id, before: type!, after }
    }
  }
}

/** Returns false when the type changed in the meantime. */
export async function setType(prisma: PrismaClient, id: string, from: string, to: string) {
  const { count } = await prisma.workout.updateMany({
    where: { id, type: from, NOT: { manuallyEditedFields: { has: 'type' } } },
    data: { type: to }
  })
  return count === 1
}

const fitSportsCommand = new Command('fit-sports')

addRepairOptions(fitSportsCommand)
  .description('Give uploaded FIT files the sport names of the app, such as Run for Running')
  .option('--user <email_or_id>', 'Only this account')
  .addHelpText(
    'after',
    `
Run it on production only after the release that stores the new names. The older version would write
the old ones again.

Only workouts with the source fit_file are changed, and only if their type is still the one that the
import wrote. The kind of a sport, such as trail or indoor, comes from the stored file summary. The
output has ids and types only. An interrupted run can be repeated.

Restoring leaves a workout alone if its type changed since the run.
`
  )
  .action((options) =>
    runRepair(options, async (prisma, isProd, apply) => {
      const user = options.user
        ? await prisma.user.findFirstOrThrow({
            where: { OR: [{ id: options.user }, { email: options.user }] },
            select: { id: true }
          })
        : undefined

      if (options.restore) {
        const steps = readRepairUndoFile<FitSportStep>(
          options.restore,
          'fit-sports',
          isProd,
          (step) => step.id
        )
        const stored = new Map<string, string | null>()
        for (let i = 0; i < steps.length; i += BATCH_SIZE) {
          const workouts = await prisma.workout.findMany({
            where: {
              id: { in: steps.slice(i, i + BATCH_SIZE).map(({ id }) => id) },
              ...(user && { userId: user.id })
            },
            select: { id: true, type: true }
          })
          for (const { id, type } of workouts) stored.set(id, type)
        }
        const own = steps.filter(({ id }) => stored.has(id))
        const changed = own.filter(({ id, after }) => stored.get(id) === after)
        let restored = 0
        for (const { id, before, after } of changed) {
          if (!apply || (await setType(prisma, id, after, before))) restored++
        }
        console.log(
          `Workouts ${apply ? 'restored' : 'to restore'}: ${restored}, left as they are: ${own.length - restored}`
        )
        return
      }

      const undo = apply
        ? new RepairUndoFile<FitSportStep>('fit-sports', isProd, options.undoFile)
        : undefined
      if (undo) console.log(`Undo file, keep it: ${undo.path}`)

      const counts = new Map<string, number>()
      let skipped = 0
      let failed = 0
      for await (const step of findOldFitTypes(prisma, user?.id)) {
        const label = `${step.before} -> ${step.after}`
        try {
          if (undo) {
            undo.save(step)
            if (!(await setType(prisma, step.id, step.before, step.after))) {
              skipped++
              continue
            }
          }
          counts.set(label, (counts.get(label) ?? 0) + 1)
        } catch (error) {
          if (error instanceof UndoWriteError) throw error
          failed++
          console.error(chalk.red(`  ${step.id} failed (${describeError(error)})`))
        }
      }
      console.log(chalk.green(`\n${apply ? 'Done.' : 'Dry run complete.'}`))
      for (const [label, count] of counts) console.log(`${label}: ${count}`)
      console.log(`Changed meanwhile: ${skipped}, failed: ${failed}`)
      if (failed > 0) process.exitCode = 1
    })
  )

export default fitSportsCommand
