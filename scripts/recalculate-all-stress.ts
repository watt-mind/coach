/**
 * Trigger a global recalculation of training stress scores (CTL/ATL)
 * for all users, considering the current duplicate markings.
 *
 * Usage:
 *   Dev:  pnpm exec tsx scripts/recalculate-all-stress.ts [--dry]
 *   Prod: pnpm exec tsx scripts/recalculate-all-stress.ts --prod [--dry]
 */
import 'dotenv/config'

const useProd = process.argv.includes('--prod')
const isDryRun = process.argv.includes('--dry')
const forceTss = process.argv.includes('--force-tss')

// Set the DATABASE_URL before importing prisma to ensure the singleton uses the correct one
if (useProd) {
  if (!process.env.DATABASE_URL_PROD) {
    console.error('❌ Error: DATABASE_URL_PROD is not set in your .env file.')
    process.exit(1)
  }
  process.env.DATABASE_URL = process.env.DATABASE_URL_PROD
  console.log('🚀 TARGET: PRODUCTION DATABASE')
} else {
  console.log('🛠️  TARGET: DEVELOPMENT DATABASE')
}

if (isDryRun) {
  console.log('🧪 DRY RUN MODE: No database changes will be made.')
}

if (forceTss) {
  console.log('🔄 FORCE TSS MODE: TSS will be re-normalized for non-Intervals workouts.')
}

async function main() {
  // Use dynamic imports to ensure process.env.DATABASE_URL is set BEFORE prisma is initialized
  const { prisma } = await import('../server/utils/db')
  const { previewStressRecalculation, recalculateStressAfterDate } =
    await import('../server/utils/calculate-workout-stress')
  const { normalizeTSS } = await import('../server/utils/normalize-tss')

  console.log('🚀 Starting global training stress recalculation...')

  if (!process.env.DATABASE_URL) {
    console.error('❌ Error: DATABASE_URL is not set in your .env file.')
    process.exit(1)
  }

  if (useProd && !isDryRun) {
    console.log('⚠️  PROD SAFETY CHECK: Waiting 3 seconds... (Ctrl+C to abort)')
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }

  // Check connection
  try {
    console.log('📡 Connecting to database...')
    const users = await prisma.user.findMany({
      select: { id: true, email: true }
    })

    if (users.length === 0) {
      console.log('ℹ️ No users found in the database.')
      return
    }

    console.log(`✅ Found ${users.length} users. Starting recalculation chain...\n`)

    for (const user of users) {
      console.log(`👤 Processing user: ${user.email}`)

      // Force TSS re-normalization if requested. It writes, so a dry run skips it.
      if (forceTss && !isDryRun) {
        const workouts = await prisma.workout.findMany({
          where: { userId: user.id, isDuplicate: false, source: { not: 'intervals' } },
          orderBy: { date: 'asc' },
          select: { id: true }
        })
        for (const workout of workouts) {
          await normalizeTSS(workout.id, user.id, true)
        }
      }

      // The app's own recalculation, which advances the loads once per calendar day.
      const from = new Date(0)
      if (isDryRun) {
        const { workoutCount, changedCount } = await previewStressRecalculation(user.id, from)
        console.log(`   🧪 Dry Run: ${workoutCount} workouts, would change ${changedCount}`)
      } else {
        const workoutCount = await recalculateStressAfterDate(user.id, from)
        console.log(`   ✅ Success: Recalculated ${workoutCount} workouts.`)
      }
    }

    if (isDryRun) {
      console.log('\n✨ Dry run complete. No changes were made to the database.')
    } else {
      console.log(
        '\n✨ Global recalculation complete. Your Fitness (CTL) and Form (TSB) data is now consistent.'
      )
    }
  } catch (error: any) {
    console.error('\n❌ Fatal error during recalculation:')
    console.error(`   ${error.message || error}`)
    if (error.message?.includes('password')) {
      console.error(
        '\n   Tip: Check if your connection string contains special characters that might need encoding.'
      )
    }
    process.exit(1)
  } finally {
    try {
      const { prisma } = await import('../server/utils/db')
      await (prisma as any).$disconnect()
    } catch (e) {
      // ignore
    }
  }
}

main()
