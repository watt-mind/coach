/**
 * Print the Ollama Cloud catalogue visible to OLLAMA_API_KEY.
 *
 * The native `/api/tags` endpoint is the documented way to discover cloud model IDs
 * (docs.ollama.com/cloud). Use it to fill in OLLAMA_FLASH_MODEL / OLLAMA_PRO_MODEL /
 * OLLAMA_VISION_MODEL / OLLAMA_AUDIO_MODEL.
 */
async function listOllamaModels() {
  const apiKey = process.env.OLLAMA_API_KEY
  const baseUrl = (process.env.OLLAMA_BASE_URL || 'https://ollama.com').replace(/\/+$/, '')

  if (!apiKey) {
    console.error('OLLAMA_API_KEY not found in environment variables')
    process.exit(1)
  }

  try {
    console.log(`Fetching available Ollama models from ${baseUrl}...\n`)

    const response = await fetch(`${baseUrl}/api/tags`, {
      headers: { Authorization: `Bearer ${apiKey}` }
    })

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status} ${await response.text()}`)
    }

    const data: any = await response.json()
    const models: any[] = data.models || []

    console.log('Available Models:')
    console.log('=================\n')

    for (const model of models) {
      const name = model.name || model.model
      console.log(`✓ ${name}`)
      const details = model.details || {}
      if (details.family) console.log(`  Family: ${details.family}`)
      if (details.parameter_size) console.log(`  Parameters: ${details.parameter_size}`)
      if (details.quantization_level) console.log(`  Quantization: ${details.quantization_level}`)
      if (model.modified_at) console.log(`  Modified: ${model.modified_at}`)
      console.log('')
    }

    if (models.length === 0) {
      console.log(
        'No models returned. Ollama Cloud keys can be scoped to specific models — check https://ollama.com/settings/keys.'
      )
    }
  } catch (error) {
    console.error('Error listing models:', error)
    process.exit(1)
  }
}

listOllamaModels()
