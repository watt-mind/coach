import './init'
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
import { getUserTimezone, getStartOfDayUTC } from '../server/utils/date'
import {
  encryptLegacyYazioPassword,
  fetchYazioDailySummary,
  fetchYazioConsumedItems,
  fetchYazioProductDetails,
  findStoredYazioProduct,
  findUnresolvedYazioProductIds,
  getYazioPassword,
  hasStoredYazioData,
  hasUnresolvedYazioItems,
  mergeYazioNutritionWithExisting,
  normalizeYazioData
} from '../server/utils/yazio'
import type { IngestionResult } from './types'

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

      // Parse dates
      const start = new Date(startDate)
      const end = new Date(endDate)

      // Generate date range
      const dates = []
      const currentDate = new Date(start)

      while (currentDate <= end) {
        const year = currentDate.getUTCFullYear()
        const month = String(currentDate.getUTCMonth() + 1).padStart(2, '0')
        const day = String(currentDate.getUTCDate()).padStart(2, '0')
        dates.push(`${year}-${month}-${day}`)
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

          // An empty recent day is still merged when Yazio data is stored for it, so that food and
          // water deleted in Yazio disappear here too.
          if (totalItems === 0 && !hasHydrationOnlyData) {
            const stored = isRecentDate
              ? await nutritionRepository.getByDate(userId, dateObj)
              : null
            if (!hasStoredYazioData(stored)) {
              skippedCount++
              logger.log(`[${date}] ⊘ Skipping - no food or hydration logged`)
              continue
            }
          }

          // Products of an older day that an earlier sync could not look up
          let unresolvedProductIds: string[] = []

          if (!isRecentDate) {
            // For older dates, check if we already have complete data
            const existing = await nutritionRepository.getByDate(userId, dateObj)
            unresolvedProductIds = findUnresolvedYazioProductIds(existing)

            // Skip if record exists and already has product names (check first meal item)
            if (existing && existing.breakfast) {
              const firstItem = Array.isArray(existing.breakfast) ? existing.breakfast[0] : null
              if (
                firstItem &&
                (firstItem as any).product_name &&
                !hasUnresolvedYazioItems(existing)
              ) {
                cachedCount++
                logger.log(`[${date}] ✓ Already has product names - skipping (older date)`)
                continue
              }
            }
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

          // The day is only saved again once a lookup succeeds, not on every sync
          if (
            unresolvedProductIds.length > 0 &&
            unresolvedProductIds.every((id) =>
              enrichedItems.products?.some(
                (item: any) => item.product_id === id && item.unresolved_product
              )
            )
          ) {
            cachedCount++
            logger.log(`[${date}] ✓ Products still unknown - skipping (older date)`)
            continue
          }

          // Log simple products (already have names)
          if (items?.simple_products && items.simple_products.length > 0) {
            logger.log(`[${date}] ${items.simple_products.length} simple products (AI-generated)`)
          }

          // Normalize data with enriched items
          const nutrition = normalizeYazioData(summary, enrichedItems, userId, date)

          // Debug the final nutrition meals data
          logger.log(`[${date}] Final meal items:`)
          if (nutrition.breakfast) logger.log(`  Breakfast: ${nutrition.breakfast.length} items`)
          if (nutrition.lunch) logger.log(`  Lunch: ${nutrition.lunch.length} items`)
          if (nutrition.dinner) logger.log(`  Dinner: ${nutrition.dinner.length} items`)
          if (nutrition.snacks) logger.log(`  Snacks: ${nutrition.snacks.length} items`)

          // Log what we're about to save
          logger.log(`[${date}] 💾 Saving to database...`)

          const saved = await saveImportedNutritionDay(userId, nutrition.date, (existing) =>
            mergeYazioNutritionWithExisting(nutrition, existing)
          )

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
