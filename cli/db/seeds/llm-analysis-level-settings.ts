import type { PrismaClient } from '@prisma/client'
import { getFlashModelId, getProModelId } from '../../../server/utils/ai-config'

export const seed = async (prisma: PrismaClient, options: { force?: boolean } = {}) => {
  console.log('Seeding LLM Analysis Level Settings...')

  const settings = [
    {
      level: 'flash',
      model: 'flash',
      // Resolved from OLLAMA_FLASH_MODEL / OLLAMA_PRO_MODEL so a seed matches whatever
      // the running deployment is configured to use.
      modelId: getFlashModelId(),
      thinkingBudget: 2000,
      thinkingLevel: 'minimal',
      maxSteps: 3
    },
    {
      level: 'pro',
      model: 'pro',
      modelId: getProModelId(),
      thinkingBudget: 4000,
      thinkingLevel: 'low',
      maxSteps: 10
    },
    {
      level: 'experimental',
      model: 'flash',
      modelId: getFlashModelId(),
      thinkingBudget: 4000,
      thinkingLevel: 'high',
      maxSteps: 10
    }
  ]

  for (const setting of settings) {
    if (options.force) {
      await prisma.llmAnalysisLevelSettings.upsert({
        where: { level: setting.level },
        update: setting,
        create: setting
      })
      console.log(`  Upserted ${setting.level} settings`)
    } else {
      const existing = await prisma.llmAnalysisLevelSettings.findUnique({
        where: { level: setting.level }
      })

      if (existing) {
        console.log(`  Skipping ${setting.level} settings (already exists)`)
        continue
      }

      await prisma.llmAnalysisLevelSettings.create({
        data: setting
      })
      console.log(`  Created ${setting.level} settings`)
    }
  }

  console.log('LLM Analysis Level Settings seeded successfully.')
}
