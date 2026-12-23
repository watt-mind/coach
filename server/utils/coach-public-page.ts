import type { Prisma } from '@prisma/client'
import { resolveCoachPublicProfile } from './public-presence'

/**
 * Reads the stored coach page for a save that changes only part of it. The profile, start and
 * join pages share one column, so saves of any of them take turns on the user row.
 */
export async function lockCoachPublicProfile(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`

  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      name: true,
      visibility: true,
      publicAuthorSlug: true,
      publicDisplayName: true,
      publicBio: true,
      publicLocation: true,
      publicWebsiteUrl: true,
      publicSocialLinks: true,
      publicCoachingBrand: true,
      coachProfileEnabled: true,
      coachProfileSlug: true,
      coachPublicPage: true
    }
  })
  if (!user) throw createError({ statusCode: 404, message: 'User not found.' })

  return resolveCoachPublicProfile(user)
}
