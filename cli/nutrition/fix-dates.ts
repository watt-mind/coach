import type { Nutrition } from '@prisma/client'
import {
  formatDateUTC,
  getTimestampDateKey,
  parseCalendarDate,
  parseDateTimeInTimezone
} from '../../server/utils/date'
import { recalculateTotalsAfterItemChange } from '../../server/utils/nutrition/totals'
import { Command } from 'commander'
import { prisma } from '../../server/utils/db'
import chalk from 'chalk'

const meals = ['breakfast', 'lunch', 'dinner', 'snacks'] as const
type Meal = (typeof meals)[number]
type Changes = Partial<Record<Meal, any[]>>

function itemTime(item: any) {
  return typeof item?.logged_at === 'string' && item.logged_at.includes('T')
    ? item.logged_at
    : item?.date
}

function itemDay(item: any, timezone: string) {
  const value = itemTime(item)
  if (typeof value !== 'string') return null
  if (parseCalendarDate(value)) return value
  if (!value.includes('T') || !parseCalendarDate(value.split('T')[0]!)) return null
  const instant = parseDateTimeInTimezone(value, timezone)
  return instant && getTimestampDateKey(instant, timezone)
}

function misplacedItems(record: Nutrition, timezone: string) {
  const source: Changes = {}
  const destinations = new Map<string, Changes>()
  const day = formatDateUTC(record.date)
  for (const meal of meals) {
    const items = record[meal]
    if (!Array.isArray(items)) continue
    const kept = items.filter((item) => {
      const target = itemDay(item, timezone)
      if (!target || target === day) return true
      const changes = destinations.get(target) ?? {}
      ;(changes[meal] ??= []).push(item)
      destinations.set(target, changes)
      return false
    })
    if (kept.length !== items.length) source[meal] = kept
  }
  return { source, destinations }
}

const fixDatesCommand = new Command('fix-dates')
  .description('Fix nutrition items assigned to the wrong date record')
  .option('-u, --user <email>', 'User email to clean up')
  .option('-d, --date <date>', 'Specific date record to clean (YYYY-MM-DD)')
  .option('--apply', 'Move items for one --user after checking their current timezone')
  .action(async (options) => {
    try {
      const where: any = {}

      const email = options.user?.trim()
      if (options.apply && !email) {
        console.error(
          '--apply requires --user <email>. Preview the dates in the current timezone first.'
        )
        process.exitCode = 1
        return
      }
      if (email) {
        const user = await prisma.user.findUnique({
          where: { email },
          select: { id: true }
        })
        if (!user) {
          console.error(chalk.red('User not found'))
          process.exitCode = 1
          return
        }
        where.userId = user.id
      }

      if (options.date) {
        where.date = new Date(options.date + 'T00:00:00Z')
      }

      console.log('Checking records with criteria:', JSON.stringify(where, null, 2))

      const records = await prisma.nutrition.findMany({
        where,
        orderBy: { date: 'desc' },
        include: { user: { select: { timezone: true } } }
      })

      console.log(`Found ${records.length} records to inspect.`)
      for (const record of records) {
        const timezone = record.user.timezone || 'UTC'
        const preview = misplacedItems(record, timezone)
        if (!preview.destinations.size) continue
        if (!options.apply) {
          for (const [target, changes] of preview.destinations) {
            for (const meal of meals) {
              for (const item of changes[meal] ?? []) {
                console.log(
                  `[Preview] ${record.userId} ${formatDateUTC(record.date)} ${meal} ${itemTime(item)} -> ${target} (current timezone: ${timezone})`
                )
              }
            }
          }
          continue
        }

        await prisma.$transaction(
          async (tx) => {
            // A previous move may have appended items to this same day.
            const current = await tx.nutrition.findUniqueOrThrow({ where: { id: record.id } })
            const { source, destinations } = misplacedItems(current, timezone)
            if (!destinations.size) return
            await tx.nutrition.update({
              where: { id: current.id },
              data: { ...source, ...recalculateTotalsAfterItemChange(current, source) }
            })
            for (const [day, additions] of destinations) {
              const key = { userId: current.userId, date: parseCalendarDate(day)! }
              const target = await tx.nutrition.findUnique({ where: { userId_date: key } })
              const changes: Changes = {}
              for (const meal of meals) {
                const added = additions[meal]
                if (added) changes[meal] = [...((target?.[meal] as any[]) ?? []), ...added]
              }
              const data = {
                ...changes,
                ...recalculateTotalsAfterItemChange(target ?? {}, changes)
              }
              if (target) await tx.nutrition.update({ where: { id: target.id }, data })
              else await tx.nutrition.create({ data: { ...key, ...data } })
            }
          },
          { isolationLevel: 'Serializable' }
        )
      }
    } catch (e) {
      console.error(chalk.red('Error:'), e)
      process.exitCode = 1
    } finally {
      await prisma.$disconnect()
    }
  })

export default fixDatesCommand
