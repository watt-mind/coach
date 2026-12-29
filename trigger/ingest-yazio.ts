import './init'
import { isDeepStrictEqual } from 'node:util'
import type { Nutrition } from '@prisma/client'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import { prisma } from '../server/utils/db'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { shouldIngestNutrition } from '../server/utils/integration-settings'
import { nutritionRepository } from '../server/utils/repositories/nutritionRepository'
import { saveImportedNutritionDay } from '../server/utils/nutrition/import-save'
import { isSameDayIntake } from '../server/utils/nutrition/same-intake'
import { metabolicService } from '../server/utils/services/metabolicService'
import { nutritionPlanService } from '../server/utils/services/nutritionPlanService'
import { formatDateUTC, getStartOfDayUTC, getUserTimezone, toStoredDay } from '../server/utils/date'
import {
  encryptLegacyYazioPassword,
  fetchYazioDailySummary,
  fetchYazioConsumedItems,
  fetchYazioProductDetails,
  findStoredYazioProduct,
  findUnresolvedYazioProductIds,
  getYazioPassword,
  hasStoredYazioData,
  mergeYazioNutritionWithExisting,
  normalizeYazioData
} from '../server/utils/yazio'
import type { IngestionResult } from './types'

/** The part of a stored or fetched day that describes what was logged. */
function yazioLog(rawJson: any) {
  const { summary, items } = JSON.parse(JSON.stringify(rawJson ?? {}))
  return {
    items,
    meals: summary?.meals,
    goals: summary?.goals,
    water: summary?.water_intake
  }
}

/** An expired cache entry, or the product as an earlier sync stored it on this day. */
async function findKnownYazioProduct(userId: string, date: Date, productId: string) {
  const cached = await prisma.yazioProductCache.findUnique({ where: { productId } })
  if (cached?.nutrients) {
    return {
      product_name: cached.name,
      product_brand: cached.brand,
      product_nutrients: cached.nutrients
    }
  }

  const stored = findStoredYazioProduct(
    await nutritionRepository.getByDate(userId, date),
    productId
  )
  return stored
    ? {
        product_name: stored.product_name,
        product_brand: stored.product_brand,
        product_nutrients: stored.product_nutrients
      }
    : null
}

export const ingestYazioTask = task({
  id: 'ingest-yazio',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: async (payload: {
    userId: string
    startDate: string
    endDate: string
  }): Promise<IngestionResult> => {
    const { userId, startDate, endDate } = payload

    logger.log('='.repeat(60))
    logger.log('🍽️  YAZIO SYNC STARTING')
    logger.log('='.repeat(60))
    logger.log(`User ID: ${userId}`)
    logger.log(`Date Range: ${startDate} to ${endDate}`)

    // Fetch integration
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'yazio'
        }
      }
    })

    if (!integration) {
      logger.log('Yazio integration not found for user; skipping ingestion', { userId })
      return integrationDisconnectedResult('Yazio', { userId, startDate, endDate })
    }

    logger.log(`✓ Found Yazio integration (ID: ${integration.id})`)

    // Update sync status
    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
      return integrationDisconnectedResult('Yazio', { userId, startDate, endDate })
    }

    try {
      const settings = (integration.settings as Record<string, any> | null) || {}
      if (!shouldIngestNutrition(settings)) {
        logger.log('[YAZIO SYNC] Nutrition Disabled - Skipping')
        await writeSyncStatus(integration.id, {
          syncStatus: 'SUCCESS',
          lastSyncAt: new Date(),
          errorMessage: null
        })

        return {
          success: true,
          counts: {
            nutrition: 0
          },
          userId,
          startDate,
          endDate
        }
      }

      // Fail the whole sync here; errors of single dates below are skipped.
      getYazioPassword(integration)

      const timezone = await getUserTimezone(userId)
      const start = toStoredDay(new Date(startDate), timezone)
      const end = toStoredDay(new Date(endDate), timezone)

      // Generate date range
      const dates: string[] = []
      const currentDate = new Date(start)

      while (currentDate <= end) {
        dates.push(formatDateUTC(currentDate))
        currentDate.setUTCDate(currentDate.getUTCDate() + 1)
      }

      logger.log('-'.repeat(60))
      logger.log(`📅 Generated ${dates.length} dates to process`)
      logger.log(`   First: ${dates[0]}`)
      logger.log(`   Last: ${dates[dates.length - 1]}`)
      logger.log('-'.repeat(60))

      let upsertedCount = 0
      let skippedCount = 0
      let errorCount = 0
      let lastError = ''
      let cachedCount = 0
      let dbCacheHits = 0
      let apiFetches = 0
      const changedDays: Date[] = []

      logger.log('')

      for (const date of dates) {
        try {
          logger.log(`[${date}] Fetching data...`)

          // Fetch daily summary and consumed items
          const [summary, items] = await Promise.all([
            fetchYazioDailySummary(integration, date),
            fetchYazioConsumedItems(integration, date)
          ])

          // A response without a body must not pass for an empty day, which clears stored items
          if (!summary || !Array.isArray(items?.products)) {
            throw new Error('Yazio returned no data')
          }

          const productsCount = items?.products?.length || 0
          const simpleProductsCount = items?.simple_products?.length || 0
          const recipePortionsCount = items?.recipe_portions?.length || 0
          const totalItems = productsCount + simpleProductsCount + recipePortionsCount
          const waterIntake = Number(summary?.water_intake || 0)
          const hasHydrationOnlyData = waterIntake > 0

          logger.log(
            `[${date}] Found ${totalItems} items (${productsCount} products, ${simpleProductsCount} simple, ${recipePortionsCount} recipes)`
          )

          // Check if this is a recent date (today, yesterday, or last 2 days)
          // Recent dates should always be re-synced to catch new meals added throughout the day
          const dateObj = new Date(
            Date.UTC(
              parseInt(date.split('-')[0]!),
              parseInt(date.split('-')[1]!) - 1,
              parseInt(date.split('-')[2]!)
            )
          )
          const today = new Date()
          const daysDiff = Math.floor((today.getTime() - dateObj.getTime()) / (1000 * 60 * 60 * 24))
          const isRecentDate = daysDiff <= 2 // Today, yesterday, or 2 days ago

          // An empty day is still merged when Yazio data is stored for it, so that food and
          // water deleted in Yazio disappear here too.
          if (totalItems === 0 && !hasHydrationOnlyData) {
            const stored = await nutritionRepository.getByDate(userId, dateObj)
            if (!hasStoredYazioData(stored)) {
              skippedCount++
              logger.log(`[${date}] ⊘ Skipping - no food or hydration logged`)
              continue
            }
          }

          // Products of an older day that an earlier sync could not look up
          let unresolvedProductIds: string[] = []
          let storedLog: unknown

          if (!isRecentDate) {
            const existing = await nutritionRepository.getByDate(userId, dateObj)
            unresolvedProductIds = findUnresolvedYazioProductIds(existing)
            storedLog = yazioLog(existing?.rawJson)
          } else {
            logger.log(`[${date}] Recent date - will update even if data exists`)
          }

          logger.log(
            `[${date}] Processing ${productsCount} products + ${simpleProductsCount} simple_products`
          )

          // Fetch product details to get names (simple_products already have names)
          const enrichedItems = { ...items }

          if (items?.products && items.products.length > 0) {
            const productsWithDetails = await Promise.all(
              items.products.map(async (item, index) => {
                try {
                  // Check database cache first
                  const cached = await prisma.yazioProductCache.findUnique({
                    where: {
                      productId: item.product_id
                    }
                  })

                  let productDetails

                  if (cached && cached.expiresAt > new Date()) {
                    // Use cached data
                    dbCacheHits++
                    logger.log(
                      `[${date}] Product ${index + 1}/${items.products.length}: ${item.product_id} (DB cached)`
                    )
                    productDetails = {
                      name: cached.name,
                      brand: cached.brand,
                      base_unit: cached.baseUnit,
                      nutrients: cached.nutrients
                    }
                  } else {
                    // Fetch from API
                    apiFetches++
                    logger.log(
                      `[${date}] Fetching product ${index + 1}/${items.products.length}: ${item.product_id}`
                    )
                    productDetails = await fetchYazioProductDetails(integration, item.product_id)
                    if (!productDetails) throw new Error('Yazio returned no product')

                    // Cache in database with 1 year TTL
                    const expiresAt = new Date()
                    expiresAt.setFullYear(expiresAt.getFullYear() + 1)

                    await prisma.yazioProductCache.upsert({
                      where: { productId: item.product_id },
                      create: {
                        productId: item.product_id,
                        name: productDetails.name || 'Unknown Product',
                        brand: productDetails.brand,
                        baseUnit: productDetails.base_unit,
                        nutrients: productDetails.nutrients,
                        expiresAt
                      },
                      update: {
                        name: productDetails.name || 'Unknown Product',
                        brand: productDetails.brand,
                        baseUnit: productDetails.base_unit,
                        nutrients: productDetails.nutrients,
                        expiresAt,
                        fetchedAt: new Date()
                      }
                    })
                  }

                  const enriched = {
                    ...item,
                    product_name: productDetails?.name || 'Unknown Product',
                    product_brand: productDetails?.brand || null,
                    product_nutrients: productDetails?.nutrients || null
                  }
                  logger.log(`[${date}] → product ${item.product_id} resolved`)
                  return enriched
                } catch (error) {
                  logger.error(`[${date}] ✗ Failed to fetch product ${item.product_id}:`, {
                    error: error instanceof Error ? error.message : String(error)
                  })
                  // What was known about the product before beats importing it as empty
                  const known = await findKnownYazioProduct(userId, dateObj, item.product_id)
                  return {
                    ...item,
                    ...(known || { product_name: 'Unknown Product', unresolved_product: true })
                  }
                }
              })
            )
            enrichedItems.products = productsWithDetails
          }

          // Log simple products (already have names)
          if (items?.simple_products && items.simple_products.length > 0) {
            logger.log(`[${date}] ${items.simple_products.length} simple products (AI-generated)`)
          }

          // Normalize data with enriched items
          const nutrition = normalizeYazioData(summary, enrichedItems, userId, date)

          // A day with unknown products is saved again once something changed, not on every sync
          if (
            unresolvedProductIds.length > 0 &&
            isDeepStrictEqual(yazioLog(nutrition.rawJson), storedLog)
          ) {
            cachedCount++
            logger.log(`[${date}] ✓ Products still unknown - skipping (older date)`)
            continue
          }

          // Debug the final nutrition meals data
          logger.log(`[${date}] Final meal items:`)
          if (nutrition.breakfast) logger.log(`  Breakfast: ${nutrition.breakfast.length} items`)
          if (nutrition.lunch) logger.log(`  Lunch: ${nutrition.lunch.length} items`)
          if (nutrition.dinner) logger.log(`  Dinner: ${nutrition.dinner.length} items`)
          if (nutrition.snacks) logger.log(`  Snacks: ${nutrition.snacks.length} items`)

          // Log what we're about to save
          logger.log(`[${date}] 💾 Saving to database...`)

          let before = null as Nutrition | null
          const saved = await saveImportedNutritionDay(userId, nutrition.date, (existing) => {
            before = existing
            return mergeYazioNutritionWithExisting(nutrition, existing)
          })
          if (!before || !isSameDayIntake(saved, before)) changedDays.push(nutrition.date)

          await nutritionPlanService.reconcileAfterChange(userId, nutrition.date, timezone)
          upsertedCount++
          logger.log(`[${date}] ✅ Synced successfully (ID: ${saved.id})`)
          logger.log('')
        } catch (error: any) {
          errorCount++
          lastError = error?.message || String(error)
          logger.error(`[${date}] ❌ ERROR:`, { error: error?.message || String(error) })
          logger.error(`[${date}] Stack:`, { stack: error instanceof Error ? error.stack : 'N/A' })
          logger.log('')
          // Continue with other dates
        }
      }

      // Once for all of them: each ended day starts from the one before
      if (changedDays.length > 0) await metabolicService.recloseDays(userId, changedDays)

      logger.log('='.repeat(60))
      logger.log('📊 SYNC SUMMARY')
      logger.log('='.repeat(60))
      logger.log(`✅ Successfully synced: ${upsertedCount} days`)
      logger.log(`✓  Already cached: ${cachedCount} days`)
      logger.log(`⊘  Skipped (no data): ${skippedCount} days`)
      logger.log(`❌ Errors: ${errorCount} days`)
      logger.log(`📆 Total processed: ${dates.length} days`)
      logger.log('')
      logger.log('🗄️  Product Cache Stats:')
      logger.log(`   DB cache hits: ${dbCacheHits}`)
      logger.log(`   API fetches: ${apiFetches}`)
      logger.log(`   Total products processed: ${dbCacheHits + apiFetches}`)
      logger.log('='.repeat(60))

      if (errorCount < dates.length) {
        try {
          await encryptLegacyYazioPassword(integration)
        } catch {
          logger.warn('Failed to encrypt the stored Yazio credentials; the next sync tries again')
        }
      }

      if (errorCount > 0 && errorCount === dates.length) {
        throw new Error(`Yazio sync failed for every day: ${lastError}`)
      }

      // Update sync status. The last successful sync stays put while some days are missing.
      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        ...(errorCount > 0
          ? { errorMessage: `${errorCount} of ${dates.length} days failed to sync: ${lastError}` }
          : { lastSyncAt: new Date(), errorMessage: null })
      })

      return {
        success: true,
        counts: {
          nutrition: upsertedCount
        },
        userId,
        startDate,
        endDate
      }
    } catch (error) {
      logger.error('Error ingesting Yazio data', { error })

      const recorded = await writeSyncStatus(
        integration.id,
        {
          syncStatus: 'FAILED',
          errorMessage: error instanceof Error ? error.message : 'Unknown error'
        },
        { ingestionFailed: true }
      )
      // Disconnected during the run: whatever failed, there is nothing left to retry.
      if (!recorded) {
        return integrationDisconnectedResult('Yazio', { userId, startDate, endDate })
      }

      throw error
    }
  }
})
