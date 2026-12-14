import { Command } from 'commander'
import chalk from 'chalk'
import { getOllamaBaseUrl, getOllamaApiKey } from '../../server/utils/ai-provider'

/**
 * List the models this API key can reach on Ollama Cloud.
 *
 * `https://ollama.com/api/tags` is the native (non-OpenAI) catalogue endpoint and is the
 * one the docs point at for discovering cloud model IDs.
 */
export const modelsCommand = new Command('models')
  .description('List available Ollama Cloud models from the API')
  .action(async () => {
    const apiKey = getOllamaApiKey()
    if (!apiKey) {
      console.error(chalk.red('OLLAMA_API_KEY not found in environment variables'))
      process.exit(1)
    }

    try {
      const base = getOllamaBaseUrl().replace(/\/v1$/, '')
      console.log(chalk.blue(`Fetching available Ollama models from ${base}...\n`))

      const response = await fetch(`${base}/api/tags`, {
        headers: { Authorization: `Bearer ${apiKey}` }
      })

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status} ${await response.text()}`)
      }

      const data: any = await response.json()
      const models: any[] = data.models || []

      if (models.length === 0) {
        console.log(chalk.yellow('No models returned for this API key.'))
        return
      }

      console.log(chalk.bold('Available Models:'))
      console.log('=================\n')

      for (const model of models) {
        console.log(chalk.cyan(`✓ ${model.name || model.model}`))
        if (model.modified_at) console.log(`  Modified: ${model.modified_at}`)
        if (model.size) console.log(`  Size: ${model.size}`)
        const details = model.details || {}
        if (details.family) console.log(`  Family: ${details.family}`)
        if (details.parameter_size) console.log(`  Parameters: ${details.parameter_size}`)
        if (details.quantization_level) console.log(`  Quantization: ${details.quantization_level}`)
        console.log('---')
      }
    } catch (error) {
      console.error(chalk.red('Error listing models:'), error)
      process.exit(1)
    }
  })
