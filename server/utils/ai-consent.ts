import { prisma } from './db'

/**
 * The athlete's permission to share personal data with the AI provider. Null means that they
 * were never asked, which allows processing. A withdrawal stops every AI job that the athlete
 * didn't start themselves; the automation switches keep their value for when it is given again.
 */
export function allowsAutomaticAi(
  user: { aiConsentGranted?: boolean | null } | null | undefined
): boolean {
  return user?.aiConsentGranted !== false
}

export async function userAllowsAutomaticAi(userId: string): Promise<boolean> {
  return allowsAutomaticAi(
    await prisma.user.findUnique({ where: { id: userId }, select: { aiConsentGranted: true } })
  )
}
