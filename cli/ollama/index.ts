import { Command } from 'commander'
import { modelsCommand } from './models'
import { pricingCommand } from './pricing'

const ollamaCommand = new Command('ollama').description('Ollama Cloud model and pricing management')

ollamaCommand.addCommand(modelsCommand)
ollamaCommand.addCommand(pricingCommand)

export default ollamaCommand
