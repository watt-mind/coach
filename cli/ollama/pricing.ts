import { Command } from 'commander'
import chalk from 'chalk'
import { OLLAMA_CLOUD_MODELS, getFlashModelId, getProModelId } from '../../server/utils/ai-config'

/**
 * Print the pricing table `calculateLlmCost` uses.
 *
 * The rates live in `shared/ai-models.ts` (imported through `server/utils/ai-config.ts`)
 * so the admin UI, this CLI and cost logging cannot drift apart.
 */
export const pricingCommand = new Command('pricing')
  .description('Display the Ollama Cloud pricing used by the application')
  .action(async () => {
    console.log(chalk.bold('Current Ollama Cloud Pricing Configuration:'))
    console.log('===========================================\n')

    console.log(chalk.yellow('1. Model Pricing (shared/ai-models.ts)'))
    console.log('Authoritative rates used for all cost logging, USD per 1M tokens\n')

    for (const model of OLLAMA_CLOUD_MODELS) {
      console.log(chalk.cyan(`Model: ${model.id} — ${model.label}`))
      console.log(chalk.gray(`  Family: ${model.family}, context: ${model.contextWindow}`))
      console.log(chalk.gray(`  Capabilities: ${model.capabilities.join(', ')}`))
      console.log(`    Input:        $${model.pricing.input.toFixed(3)} / 1M tokens`)
      console.log(`    Cached input: $${model.pricing.cachedInput.toFixed(3)} / 1M tokens`)
      console.log(`    Output:       $${model.pricing.output.toFixed(3)} / 1M tokens`)
      console.log('---')
    }

    console.log('\n' + chalk.yellow('2. Active Models'))
    console.log(chalk.cyan(`  Flash (utility): ${getFlashModelId()}  [OLLAMA_FLASH_MODEL]`))
    console.log(chalk.cyan(`  Pro   (chat):    ${getProModelId()}  [OLLAMA_PRO_MODEL]`))

    console.log('\n' + chalk.green.bold('STATUS: SYNCHRONIZED'))
    console.log('CLI is displaying the same table the server bills with.')

    console.log('\n' + chalk.gray('Note: These values are defined in shared/ai-models.ts.'))
    console.log(
      chalk.gray(
        'DeepSeek V4.1 Flash is listed with peak and off-peak rates; cost logging uses the peak rate so spend is never under-reported.'
      )
    )
  })
