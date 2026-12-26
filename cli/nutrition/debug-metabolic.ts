import { Command, Option } from 'commander'
import { prisma } from '../../server/utils/db'
import { metabolicService } from '../../server/utils/services/metabolicService'
import { getTimestampDateKey } from '../../server/utils/date'
import chalk from 'chalk'
import { spawnSync } from 'node:child_process'

const debugMetabolicCommand = new Command('debug-metabolic')
  .description('Debug nutrition metabolic chain hand-offs for a specific date')
  .argument('[email]', 'User email')
  .option('-d, --date <string>', 'Target date (YYYY-MM-DD)')
  .option('-t, --time <string>', 'Simulated current time (HH:mm)')
  .option('--prod', 'Use production database')
  .option('--recalculate', 'Force recalculate the chain for this date')
  .addOption(new Option('--_internal-prod').hideHelp())
  .action(async (email, options) => {
    if (options.prod && !options._internalProd) {
      const productionUrl = process.env.DATABASE_URL_PROD
      if (!productionUrl) {
        console.error(chalk.red('DATABASE_URL_PROD is not defined.'))
        process.exitCode = 1
        return
      }

      const args = ['-s', 'cw:cli', 'nutrition', 'debug-metabolic']
      if (email) args.push(email)
      if (options.date) args.push('-d', options.date)
      if (options.time) args.push('-t', options.time)
      if (options.recalculate) args.push('--recalculate')
      args.push('--prod', '--_internal-prod')

      const child = spawnSync('pnpm', args, {
        stdio: 'inherit',
        env: {
          ...process.env,
          DATABASE_URL: productionUrl
        }
      })

      process.exitCode = child.status ?? 1
      return
    }

    try {
      if (options.prod) {
        console.log(chalk.yellow('Using PRODUCTION database.'))
      } else {
        console.log(chalk.blue('Using DEVELOPMENT database.'))
      }

      let user
      if (email) {
        user = await prisma.user.findUnique({ where: { email } })
      } else {
        user = await prisma.user.findFirst()
      }

      if (!user) {
        console.error(chalk.red('User not found'))
        return
      }

      const userId = user.id
      const dateStr = options.date || getTimestampDateKey(new Date(), user.timezone || 'UTC')
      const targetDate = new Date(dateStr + 'T00:00:00Z')

      let now = new Date()
      if (options.time) {
        now = new Date(`${dateStr}T${options.time}:00Z`) // Approximate UTC for CLI sync
      }

      if (options.recalculate) {
        console.log(chalk.magenta(`\n!!! Force Recalculating Chain for ${dateStr} ...`))
        await prisma.nutrition.updateMany({
          where: { userId, date: targetDate },
          data: {
            startingGlycogenPercentage: null,
            startingFluidDeficit: null,
            endingGlycogenPercentage: null,
            endingFluidDeficit: null
          }
        })
        // We also need to clear tomorrow's start to force it to re-fetch from today's new end
        const tomorrow = new Date(targetDate)
        tomorrow.setUTCDate(targetDate.getUTCDate() + 1)
        await prisma.nutrition.updateMany({
          where: { userId, date: tomorrow },
          data: { startingGlycogenPercentage: null, startingFluidDeficit: null }
        })
      }

      console.log(chalk.blue.bold(`\n=== Metabolic Debug for ${user.email} on ${dateStr} ===`))

      // 1. Check DB State
      const record = await prisma.nutrition.findFirst({
        where: { userId, date: targetDate }
      })

      console.log(chalk.yellow('\n1. Database State:'))
      if (record) {
        console.log(`- ID: ${record.id}`)
        console.log(`- Starting Glycogen: ${record.startingGlycogenPercentage ?? 'NULL'}`)
        console.log(`- Ending Glycogen: ${record.endingGlycogenPercentage ?? 'NULL'}`)
        console.log(`- Carbs Logged: ${record.carbs}g`)
      } else {
        console.log('- No record found for this date')
      }

      // 2. Check Yesterday
      const yesterday = new Date(targetDate)
      yesterday.setUTCDate(targetDate.getUTCDate() - 1)
      const yesterdayRecord = await prisma.nutrition.findFirst({
        where: { userId, date: yesterday }
      })

      console.log(chalk.yellow('\n2. Yesterday State:'))
      if (yesterdayRecord) {
        console.log(`- Ending Glycogen: ${yesterdayRecord.endingGlycogenPercentage ?? 'NULL'}`)
      } else {
        console.log('- No yesterday record found')
      }

      // 3. Simulation (write-path used by repair/finalize flows)
      console.log(chalk.yellow('\n3. Metabolic Chain Simulation:'))
      const stateForDay = (day: Date) =>
        options.recalculate
          ? metabolicService.repairMetabolicChain(userId, day)
          : metabolicService.getMetabolicStateForDate(userId, day)
      const chainState = await stateForDay(targetDate)
      console.log(`- Chain start: ${chalk.green(chainState.startingGlycogen.toFixed(1))}%`)

      // 4. Unified Simulation (Chart + Tank)
      const { points, liveStatus } = await metabolicService.getDailyTimeline(
        userId,
        targetDate,
        chainState.startingGlycogen,
        chainState.startingFluid,
        now
      )

      if (points.length > 0) {
        const start = points[0]
        const end = points[points.length - 1]
        console.log(`- Timeline Start: ${start.level}% (${start.time})`)
        console.log(`- Timeline End: ${end.level}% (${end.time})`)

        // Find "NOW" point in the returned points
        const nowTs = now.getTime()
        const nowIdx = points.findIndex((p) => p.timestamp > nowTs)
        const currentPoint = nowIdx > 0 ? points[nowIdx - 1] : points[points.length - 1]
        if (currentPoint) {
          console.log(
            `- Timeline @ ${options.time || 'NOW'} (${currentPoint.time}): ${chalk.bold(currentPoint.level)}%`
          )
        }
      }

      // 4. Read-only state (matches /api/nutrition/:id behavior)
      const readOnlyState = options.recalculate
        ? await metabolicService.getMetabolicStateForDate(userId, targetDate)
        : chainState
      console.log(chalk.yellow('\n4. Read-only State (Used by /api/nutrition/:id):'))
      console.log(
        `- getMetabolicStateForDate: ${chalk.cyan(readOnlyState.startingGlycogen.toFixed(1))}%`
      )

      const { points: readOnlyPoints, liveStatus: readOnlyLiveStatus } =
        await metabolicService.getDailyTimeline(
          userId,
          targetDate,
          readOnlyState.startingGlycogen,
          readOnlyState.startingFluid,
          now
        )
      if (readOnlyPoints.length > 0) {
        const nowTs = now.getTime()
        const nowIdx = readOnlyPoints.findIndex((p) => p.timestamp > nowTs)
        const currentPoint =
          nowIdx > 0 ? readOnlyPoints[nowIdx - 1] : readOnlyPoints[readOnlyPoints.length - 1]
        if (currentPoint) {
          console.log(
            `- Read-only Timeline @ ${options.time || 'NOW'} (${currentPoint.time}): ${chalk.bold(currentPoint.level)}%`
          )
        }
      }
      console.log(`- Read-only Live Status: ${chalk.bold(readOnlyLiveStatus.percentage)}%`)

      // 5. Wave Path (Used by Metabolic Horizon)
      const { points: wavePoints } = await metabolicService.getWaveRange(
        userId,
        targetDate,
        targetDate
      )
      if (wavePoints.length > 0) {
        const nowTs = now.getTime()
        const nowIdx = wavePoints.findIndex((p) => p.timestamp > nowTs)
        const currentWavePoint =
          nowIdx > 0 ? wavePoints[nowIdx - 1] : wavePoints[wavePoints.length - 1]
        const waveEnd = wavePoints[wavePoints.length - 1]

        console.log(chalk.yellow('\n5. Wave Status (Used by Metabolic Horizon):'))
        if (currentWavePoint) {
          console.log(
            `- Wave @ ${options.time || 'NOW'} (${currentWavePoint.time}): ${chalk.bold(currentWavePoint.level)}%`
          )
        }
        if (waveEnd) {
          console.log(`- Wave End-of-Day (${waveEnd.time}): ${chalk.bold(waveEnd.level)}%`)
        }
      }

      console.log(chalk.yellow('\n6. Live Status (Write-path fuel tank):'))
      console.log(`- Percentage: ${chalk.bold(liveStatus.percentage)}%`)
      console.log(`- Advice: ${liveStatus.advice}`)

      // 6. Check Next Day start
      const tomorrow = new Date(targetDate)
      tomorrow.setUTCDate(targetDate.getUTCDate() + 1)
      const tomorrowState = await stateForDay(tomorrow)
      console.log(
        `\n- Tomorrow Morning Start (Calculated): ${chalk.cyan(tomorrowState.startingGlycogen.toFixed(1))}%`
      )

      if (
        record?.endingGlycogenPercentage !== null &&
        record?.endingGlycogenPercentage !== undefined
      ) {
        console.log(`- Saved Ending Glycogen: ${record.endingGlycogenPercentage}%`)
        if (
          Math.abs((record.endingGlycogenPercentage || 0) - tomorrowState.startingGlycogen) > 0.1
        ) {
          console.log(chalk.red('!!! DISCREPANCY DETECTED between today end and tomorrow start'))
        } else {
          console.log(chalk.green('✓ Today end matches tomorrow start'))
        }
      }
    } catch (e) {
      console.error(e)
    } finally {
      await prisma.$disconnect()
    }
  })

export default debugMetabolicCommand
