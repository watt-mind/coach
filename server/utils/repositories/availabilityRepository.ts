import { prisma } from '../db'
import type { Prisma } from '@prisma/client'

/** A day with an indoor slot cannot be outdoor only. */
const allowsOutdoorOnly = (slots: unknown) =>
  !(Array.isArray(slots) && slots.some((slot) => slot?.indoorOnly))

const lockUser = (userId: string) =>
  prisma.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`

export const availabilityRepository = {
  /**
   * Get all availability records for a user, ordered by day of week (0=Sunday)
   */
  async getFullSchedule(userId: string, client: Prisma.TransactionClient = prisma) {
    return client.trainingAvailability.findMany({
      where: { userId },
      orderBy: { dayOfWeek: 'asc' }
    })
  },

  /**
   * Get availability for a specific day of the week
   */
  async getForDay(userId: string, dayOfWeek: number, client: Prisma.TransactionClient = prisma) {
    return client.trainingAvailability.findFirst({
      where: { userId, dayOfWeek }
    })
  },

  /** Replaces the whole schedule. */
  async updateSchedule(userId: string, availability: any[]) {
    return this.replaceDays({ userId }, userId, availability)
  },

  /** Replaces the given days and keeps the others. Those marked `isNew` are only added. */
  async updateDays(userId: string, availability: any[]) {
    const dayOfWeek = { in: availability.filter((day) => !day.isNew).map((day) => day.dayOfWeek) }
    return this.replaceDays({ userId, dayOfWeek }, userId, availability)
  },

  async replaceDays(
    where: Prisma.TrainingAvailabilityWhereInput,
    userId: string,
    availability: any[]
  ) {
    // Saves of the same athlete take turns, so that the rest days added by one do not count as saved
    // days for the other. All share a transaction so a failed insert keeps the saved schedule.
    const clearSchedule = prisma.trainingAvailability.deleteMany({ where })
    const createSchedule = prisma.trainingAvailability.createMany({
      data: availability.map((item: any) => ({
        userId,
        dayOfWeek: item.dayOfWeek,
        morning: item.morning ?? false,
        afternoon: item.afternoon ?? false,
        evening: item.evening ?? false,
        preferredTypes: item.preferredTypes || null,
        indoorOnly: item.indoorOnly ?? false,
        outdoorOnly: allowsOutdoorOnly(item.slots) && (item.outdoorOnly ?? false),
        gymAccess: item.gymAccess ?? false,
        bikeAccess: item.bikeAccess ?? false,
        slots: item.slots || null,
        notes: item.notes || null
      })),
      ...(availability.some((item) => item.isNew) && { skipDuplicates: true })
    })

    const [, , created] = await prisma.$transaction([
      lockUser(userId),
      clearSchedule,
      createSchedule
    ])
    return created
  },

  /**
   * Update or create availability for a specific day
   */
  async updateDay(userId: string, dayOfWeek: number, data: any) {
    const save = prisma.trainingAvailability.upsert({
      where: {
        userId_dayOfWeek: {
          userId,
          dayOfWeek
        }
      },
      create: {
        userId,
        dayOfWeek,
        ...data
      },
      // New slots can contradict a restriction of the day that they don't name.
      update: allowsOutdoorOnly(data.slots) ? data : { ...data, outdoorOnly: false }
    })
    const [, saved] = await prisma.$transaction([lockUser(userId), save])
    return saved
  },

  /**
   * Generate a descriptive summary of availability for AI context
   */
  formatForPrompt(availability: any | any[]) {
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    const records = Array.isArray(availability) ? availability : [availability]

    if (records.length === 0 || !records[0]) {
      return 'No specific training availability defined. Assume flexible schedule.'
    }

    return records
      .map((a) => {
        const dayName = dayNames[a.dayOfWeek]
        const slots = (a.slots as any[]) || []
        const legacyWindows = [
          a.morning ? 'Morning' : null,
          a.afternoon ? 'Afternoon' : null,
          a.evening ? 'Evening' : null
        ].filter(Boolean) as string[]

        if (slots.length === 0 && legacyWindows.length === 0) {
          return `${dayName}: Rest Day (no sessions planned)`
        }

        const slotDetails =
          slots.length > 0
            ? slots
                .map((s) => {
                  const parts = [`${s.startTime} ${s.name} (${s.duration}m)`]
                  if (s.activityTypes?.length) parts.push(`Types: ${s.activityTypes.join('/')}`)
                  if (s.indoorOnly) parts.push('Indoor Only')
                  return parts.join(' | ')
                })
                .join('\n    ')
            : legacyWindows.join(', ')

        const access = [
          a.bikeAccess ? 'Bike access' : null,
          a.gymAccess ? 'Gym access' : null,
          a.indoorOnly ? 'Indoor only' : null,
          a.outdoorOnly ? 'Outdoor only' : null
        ]
          .filter(Boolean)
          .join(', ')

        return `${dayName}: ${slotDetails}${access ? ` (${access})` : ''}${
          a.notes ? `\n    Notes: ${a.notes}` : ''
        }`
      })
      .join('\n')
  }
}
